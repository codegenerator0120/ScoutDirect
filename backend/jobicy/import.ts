import type { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { requestText } from "../lib/http.ts";
import { parseJobicyProfile, parseTalentListing } from "./parse.ts";
import { uncheckedJobicyProfiles, upsertJobicyProfile } from "./store.ts";
import { defaultTalentSlug, isJobicySearchUrl, jobicyHeaders, jobicyProfileUrl, jobicyTalentUrl, parseJobicyUrl } from "./urls.ts";

export type TextGetter = (url: string) => Promise<string>;

function delayMs() {
  return Math.max(0, Number(process.env.JOBICY_REQUEST_DELAY_MS || 400));
}

function maxPages() {
  return Math.max(1, Number(process.env.JOBICY_MAX_PAGES || 80));
}

function enrichLimit() {
  return Math.max(0, Number(process.env.JOBICY_ENRICH_LIMIT || 40));
}

async function getHtml(url: string, getText?: TextGetter, retries = 2) {
  if (getText) return getText(url);
  return requestText(url, { headers: jobicyHeaders }, retries);
}

async function pause(signal?: AbortSignal) {
  const wait = delayMs();
  if (wait) await sleep(wait, undefined, signal ? { signal } : undefined);
}

export async function importJobicyProfile(db: DatabaseSync, rawUrl: string, options: { getText?: TextGetter; signal?: AbortSignal } = {}) {
  if (isJobicySearchUrl(rawUrl)) throw Error("Jobicy search URLs are not used");
  const parsed = parseJobicyUrl(rawUrl);
  if (!parsed || parsed.kind !== "profile") throw Error("Jobicy profile URL required");
  const html = await getHtml(parsed.url, options.getText, 1);
  const profile = parseJobicyProfile(html, parsed.url);
  if (!profile) throw Error("Could not read that Jobicy profile");
  const saved = upsertJobicyProfile(db, profile, { profileChecked: true });
  return { ...saved, profile };
}

async function enrichProfiles(db: DatabaseSync, options: { getText?: TextGetter; signal?: AbortSignal; limit?: number; onProgress?: (message: string, page: number) => void }) {
  const pending = uncheckedJobicyProfiles(db, options.limit ?? enrichLimit());
  let enriched = 0;
  for (const [index, row] of pending.entries()) {
    if (options.signal?.aborted) break;
    options.onProgress?.("Reading Jobicy profile " + row.jobicy_id, index + 1);
    try {
      const html = await getHtml(row.profile_url || jobicyProfileUrl(row.jobicy_id), options.getText, 0);
      const profile = parseJobicyProfile(html, row.profile_url);
      if (profile) {
        upsertJobicyProfile(db, profile, { profileChecked: true });
        enriched += 1;
      }
    } catch (error) {
      if (/HTTP 429/.test((error as Error).message || "")) break;
      /* keep listing data when a profile page is blocked */
    }
    if (index < pending.length - 1) await pause(options.signal);
  }
  return enriched;
}

export async function fetchJobicyProfiles(
  db: DatabaseSync,
  options: {
    getText?: TextGetter;
    signal?: AbortSignal;
    slug?: string;
    maxPages?: number;
    enrich?: boolean;
    onProgress?: (update: { message: string; fetched: number; saved: number; page: number }) => void;
  } = {},
) {
  const slug = options.slug || defaultTalentSlug;
  const pageLimit = options.maxPages ?? maxPages();
  let found = 0;
  let imported = 0;
  let page = 1;
  while (page <= pageLimit) {
    if (options.signal?.aborted) break;
    const url = jobicyTalentUrl(slug, page);
    options.onProgress?.({ message: "Reading Jobicy talent page " + page, fetched: found, saved: imported, page });
    let html = "";
    try {
      html = await getHtml(url, options.getText, 2);
    } catch (error) {
      if (page === 1) throw error;
      break;
    }
    const cards = parseTalentListing(html);
    if (!cards.length) break;
    for (const card of cards) {
      found += 1;
      const saved = upsertJobicyProfile(db, card);
      if (saved.created) imported += 1;
    }
    page += 1;
    if (page <= pageLimit) await pause(options.signal);
  }
  let enriched = 0;
  if (options.enrich !== false) {
    enriched = await enrichProfiles(db, {
      getText: options.getText,
      signal: options.signal,
      onProgress: (message, current) => options.onProgress?.({ message, fetched: found, saved: imported, page: current }),
    });
  }
  return { found, imported, enriched, pages: page - 1 };
}

export async function importJobicySource(db: DatabaseSync, rawUrl: string, options: { getText?: TextGetter; signal?: AbortSignal } = {}) {
  if (isJobicySearchUrl(rawUrl)) throw Error("Jobicy search URLs are not used");
  const parsed = parseJobicyUrl(rawUrl);
  if (!parsed) throw Error("Jobicy profile or talent URL required");
  if (parsed.kind === "profile") return importJobicyProfile(db, parsed.url, options);
  return fetchJobicyProfiles(db, { ...options, slug: parsed.slug });
}
