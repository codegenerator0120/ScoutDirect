import type { DatabaseSync } from "node:sqlite";
import { requestText } from "../lib/http.ts";
import { importSubstackSource, type TextGetter } from "./import.ts";
import { substackLog } from "./log.ts";
import { assertRobotsAllowed } from "./robots.ts";
import { normalizePublicationUrl, normalizeSubstackUsername } from "./urls.ts";

export type ProfileSearchHit = {
  handle: string;
  name: string;
  publicationUrl: string;
  profileUrl: string;
};

function publicationUrlFromHit(hit: Record<string, unknown>) {
  const primary = hit.primaryPublication && typeof hit.primaryPublication === "object" ? (hit.primaryPublication as Record<string, unknown>) : null;
  const custom = typeof primary?.custom_domain === "string" ? primary.custom_domain.trim() : "";
  const subdomain = typeof primary?.subdomain === "string" ? primary.subdomain.trim() : "";
  if (custom) return "https://" + custom.replace(/^https?:\/\//, "").replace(/\/+$/, "") + "/";
  if (subdomain) return "https://" + subdomain + ".substack.com/";
  return "";
}

export function normalizeSearchQuery(raw: string) {
  const text = String(raw || "").trim();
  if (!text) return "";
  try {
    const url = new URL(text);
    if (url.hostname.replace(/^www\./, "") === "substack.com" && url.pathname.startsWith("/search/")) {
      return decodeURIComponent(url.pathname.slice("/search/".length)).trim();
    }
  } catch {
    /* plain query */
  }
  return text;
}

export function profileSearchApiUrl(query: string, page = 0) {
  return "https://substack.com/api/v1/profile/search?query=" + encodeURIComponent(query) + "&page=" + page;
}

export function parseProfileSearch(payload: unknown): { results: ProfileSearchHit[]; more: boolean } {
  const data = payload && typeof payload === "object" ? (payload as { results?: unknown; more?: unknown }) : {};
  const rows = Array.isArray(data.results) ? data.results : [];
  const results: ProfileSearchHit[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const hit = row as Record<string, unknown>;
    const handle = normalizeSubstackUsername(typeof hit.handle === "string" ? hit.handle : "");
    if (!handle) continue;
    results.push({
      handle,
      name: typeof hit.name === "string" ? hit.name : handle,
      publicationUrl: publicationUrlFromHit(hit),
      profileUrl: "https://substack.com/@" + handle,
    });
  }
  return { results, more: Boolean(data.more) };
}

function alreadyImported(db: DatabaseSync, hit: ProfileSearchHit) {
  const byUser = db.prepare("SELECT id FROM substack_profiles WHERE username = ? LIMIT 1").get(hit.handle);
  if (byUser) return true;
  if (!hit.publicationUrl) return false;
  const publicationUrl = normalizePublicationUrl(hit.publicationUrl);
  const byPub = db
    .prepare(
      `SELECT sp.id FROM substack_profiles sp
       JOIN substack_publications pub ON pub.id = sp.publication_id
       WHERE pub.publication_url = ? LIMIT 1`,
    )
    .get(publicationUrl);
  return Boolean(byPub);
}

export async function fetchSubstackSearch(
  db: DatabaseSync,
  rawQuery: string,
  options: { getText?: TextGetter; checkRobots?: boolean; maxPages?: number; maxNew?: number } = {},
) {
  const query = normalizeSearchQuery(rawQuery);
  if (!query) throw Error("Search query required");
  const getText = options.getText || ((url: string) => requestText(url));
  const checkRobots = options.checkRobots !== false;
  const maxPages = Math.max(1, options.maxPages || 10);
  const maxNew = Math.max(1, options.maxNew || 40);
  const found: ProfileSearchHit[] = [];
  const imported = [];
  const skipped = [];
  let page = 0;
  let more = true;

  while (more && page < maxPages && imported.length < maxNew) {
    const apiUrl = profileSearchApiUrl(query, page);
    if (checkRobots) await assertRobotsAllowed(apiUrl, getText);
    const payload = JSON.parse(await getText(apiUrl));
    const parsed = parseProfileSearch(payload);
    more = parsed.more;
    for (const hit of parsed.results) {
      found.push(hit);
      if (alreadyImported(db, hit)) {
        skipped.push({ handle: hit.handle, reason: "already imported" });
        continue;
      }
      if (imported.length >= maxNew) break;
      const source = hit.publicationUrl || hit.profileUrl;
      try {
        const result = await importSubstackSource(db, source, { getText, checkRobots });
        imported.push({ handle: hit.handle, name: hit.name, source, ...result });
        substackLog("search_imported", { query, handle: hit.handle, source });
      } catch (error) {
        skipped.push({ handle: hit.handle, reason: (error as Error).message });
        substackLog("search_error", { query, handle: hit.handle, error: (error as Error).message });
      }
    }
    page += 1;
  }

  return {
    query,
    searchUrl: "https://substack.com/search/" + encodeURIComponent(query) + "?searching=profile",
    pages: page,
    found: found.length,
    imported: imported.length,
    skipped: skipped.length,
    results: imported,
    skippedResults: skipped,
  };
}
