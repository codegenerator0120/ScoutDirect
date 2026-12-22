import { setTimeout as sleep } from "node:timers/promises";
import type { DatabaseSync } from "node:sqlite";
import { upsertRawCandidate } from "../discovery/store.ts";
import { requestText } from "../lib/http.ts";
import { normalizeGithub, normalizeLinkedin, normalizeUrl } from "../lib/normalize.ts";
import { parseRss } from "../lib/rss.ts";
import { classifyTechnologies } from "../lib/tech.ts";
import { parseAboutPage } from "./about.ts";
import { detectCompany, detectRole, isTechnicalProfile, matchKeywords, statedAvailability, substackKeywords } from "./keywords.ts";
import { verifySubstackLocation } from "./location.ts";
import { substackLog } from "./log.ts";
import { assertRobotsAllowed } from "./robots.ts";
import { addFeed, findExistingPersonId, listFeeds } from "./store.ts";
import {
  extractPublicationFromHtml,
  extractPublicLinks,
  isIgnoredWebsite,
  normalizePublicationUrl,
  normalizeSubstackProfileUrl,
  parseSubstackUrl,
  publicationAboutUrl,
  publicationFeedUrl,
} from "./urls.ts";

export type TextGetter = (url: string) => Promise<string>;

const feedCache = new Map<string, { at: number; body: string }>();

function now() {
  return new Date().toISOString();
}

function cacheTtlMs() {
  return Math.max(0, Number(process.env.SUBSTACK_CACHE_TTL_SECONDS || 900)) * 1000;
}

function requestDelayMs() {
  return Math.max(0, Number(process.env.SUBSTACK_REQUEST_DELAY_MS || 800));
}

function configuredKeywords() {
  const raw = process.env.SUBSTACK_KEYWORDS;
  if (!raw) return substackKeywords;
  return raw.split(",").map((item) => item.trim()).filter(Boolean);
}

async function getPublicText(url: string, getText: TextGetter, checkRobots: boolean) {
  if (checkRobots) await assertRobotsAllowed(url, getText);
  const cached = feedCache.get(url);
  if (cached && Date.now() - cached.at < cacheTtlMs()) return cached.body;
  const body = await getText(url);
  feedCache.set(url, { at: Date.now(), body });
  return body;
}

function latestItem(items: { title: string; link: string; pubDate: string | null }[]) {
  return [...items].sort((a, b) => String(b.pubDate || "").localeCompare(String(a.pubDate || "")))[0] || null;
}

function saveEvidence(db: DatabaseSync, profileId: number, kind: string, sourceUrl: string, excerpt: string) {
  const clipped = excerpt.slice(0, 1000);
  const existing = db.prepare("SELECT id FROM substack_evidence WHERE profile_id = ? AND kind = ? AND excerpt = ? LIMIT 1").get(profileId, kind, clipped);
  if (existing) return;
  db.prepare("INSERT INTO substack_evidence (profile_id, kind, source_url, excerpt, collected_at) VALUES (?, ?, ?, ?, ?)").run(
    profileId,
    kind,
    sourceUrl,
    clipped,
    now(),
  );
}

export async function resolveSource(rawUrl: string, getText: TextGetter, checkRobots = true) {
  const parsed = parseSubstackUrl(rawUrl);
  if (parsed.kind !== "profile") return parsed;
  const html = await getPublicText(parsed.profileUrl || parsed.inputUrl, getText, checkRobots);
  const publicationUrl = extractPublicationFromHtml(html);
  if (!publicationUrl) throw Error("Could not find a public publication URL on the Substack profile");
  const publication = parseSubstackUrl(publicationUrl);
  return {
    ...publication,
    kind: "profile" as const,
    username: parsed.username,
    profileUrl: parsed.profileUrl,
    inputUrl: parsed.inputUrl,
  };
}

export async function importSubstackSource(
  db: DatabaseSync,
  rawUrl: string,
  options: { getText?: TextGetter; checkRobots?: boolean; persistFeed?: boolean } = {},
) {
  const getText = options.getText || ((url: string) => requestText(url));
  const checkRobots = options.checkRobots !== false;
  const resolved = await resolveSource(rawUrl, getText, checkRobots);
  if (!resolved.feedUrl || !resolved.publicationUrl) throw Error("Could not resolve a publication RSS feed");

  if (options.persistFeed !== false) {
    addFeed(db, {
      inputUrl: resolved.inputUrl,
      feedUrl: resolved.feedUrl,
      publicationUrl: resolved.publicationUrl,
      label: resolved.username,
    });
  }

  await sleep(requestDelayMs());
  let xml = "";
  try {
    xml = await getPublicText(resolved.feedUrl, getText, checkRobots);
  } catch (error) {
    const message = (error as Error).message;
    db.prepare("UPDATE substack_feeds SET last_checked_at = ?, last_error = ? WHERE feed_url = ?").run(now(), message, resolved.feedUrl);
    substackLog("feed_error", { feedUrl: resolved.feedUrl, error: message });
    throw error;
  }

  let feed;
  try {
    feed = parseRss(xml);
  } catch (error) {
    const message = (error as Error).message;
    db.prepare("UPDATE substack_feeds SET last_checked_at = ?, last_error = ? WHERE feed_url = ?").run(now(), message, resolved.feedUrl);
    throw error;
  }

  const publicationUrl = normalizePublicationUrl(feed.link || resolved.publicationUrl);
  const aboutUrl = publicationAboutUrl(publicationUrl);
  let about = { name: null as string | null, bio: null as string | null, handle: null as string | null, text: "", links: { github: null as string | null, linkedin: null as string | null, website: null as string | null } };
  if (aboutUrl) {
    try {
      await sleep(requestDelayMs());
      const html = await getPublicText(aboutUrl, getText, checkRobots);
      about = parseAboutPage(html);
    } catch (error) {
      substackLog("about_error", { aboutUrl, error: (error as Error).message });
    }
  }
  const articleText = feed.items.map((item) => item.title + " " + item.description).join("\n");
  const blob = [feed.title, feed.description, about.text, about.bio, articleText].filter(Boolean).join("\n");
  const feedLinks = extractPublicLinks([feed.title, feed.description].filter(Boolean).join("\n"));
  const links = {
    github: about.links.github || feedLinks.github,
    linkedin: about.links.linkedin || feedLinks.linkedin,
    website: [about.links.website, feedLinks.website].find((url) => url && !isIgnoredWebsite(url)) || null,
  };
  const keywords = matchKeywords(blob, configuredKeywords());
  const skills = [...new Set([...keywords, ...classifyTechnologies(blob).map((item) => item.name)])];
  const role = detectRole(blob);
  const technical = isTechnicalProfile(blob);
  const location = verifySubstackLocation([feed.title, feed.description, about.bio, about.text].filter(Boolean).join("\n"));
  const availability = statedAvailability([feed.description, about.bio, blob].filter(Boolean).join("\n"));
  const company = detectCompany([about.bio, feed.description].filter(Boolean).join("\n"));
  const latest = latestItem(feed.items);
  const username =
    resolved.username ||
    about.handle ||
    (publicationUrl.includes(".substack.com") ? new URL(publicationUrl).hostname.replace(/\.substack\.com$/, "") : null);
  const profileUrl = resolved.profileUrl || (username ? normalizeSubstackProfileUrl(username) : null);
  const fullName = about.name || feed.items.find((item) => item.author)?.author || feed.title || null;
  const at = now();

  db.exec("BEGIN");
  let publicationId = 0;
  try {
    db.prepare(
      `INSERT INTO substack_publications (publication_url, feed_url, name, description, author_name, author_username, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(publication_url) DO UPDATE SET
         feed_url = excluded.feed_url,
         name = excluded.name,
         description = excluded.description,
         author_name = COALESCE(excluded.author_name, substack_publications.author_name),
         author_username = COALESCE(excluded.author_username, substack_publications.author_username),
         updated_at = excluded.updated_at`,
    ).run(publicationUrl, resolved.feedUrl, feed.title || null, feed.description || null, fullName, username, at);
    publicationId = Number((db.prepare("SELECT id FROM substack_publications WHERE publication_url = ?").get(publicationUrl) as { id: number }).id);

    for (const item of feed.items) {
      db.prepare(
        `INSERT INTO substack_articles (publication_id, guid, title, url, published_at, summary)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(publication_id, guid) DO UPDATE SET
           title = excluded.title,
           url = excluded.url,
           published_at = COALESCE(excluded.published_at, substack_articles.published_at),
           summary = excluded.summary`,
      ).run(publicationId, item.guid, item.title || null, normalizeUrl(item.link) || item.link || null, item.pubDate, item.description || null);
    }

    const existingGuids = new Set(feed.items.map((item) => item.guid));
    const stored = db.prepare("SELECT id, guid FROM substack_articles WHERE publication_id = ?").all(publicationId) as Array<{ id: number; guid: string }>;
    for (const row of stored) {
      if (!existingGuids.has(row.guid)) db.prepare("DELETE FROM substack_articles WHERE id = ?").run(row.id);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  db.prepare("UPDATE substack_feeds SET last_checked_at = ?, last_error = NULL, publication_url = ? WHERE feed_url = ?").run(at, publicationUrl, resolved.feedUrl);

  if (!technical) {
    substackLog("skipped_nontechnical", { publicationUrl, title: feed.title });
    return { skipped: true as const, reason: "nontechnical", publicationUrl, feedUrl: resolved.feedUrl, articles: feed.items.length };
  }

  const storedPerson = db
    .prepare(
      `SELECT sp.person_id AS id FROM substack_profiles sp
       WHERE sp.publication_id = ? AND sp.person_id IS NOT NULL LIMIT 1`,
    )
    .get(publicationId) as { id: number } | undefined;
  const existingPersonId =
    storedPerson?.id ||
    findExistingPersonId(db, {
      username,
      profileUrl,
      publicationUrl,
      github: links.github,
      linkedin: links.linkedin,
      website: links.website,
    });

  const upsert = upsertRawCandidate(db, {
    platform: "substack",
    externalId: publicationUrl,
    username,
    fullName,
    title: role,
    headline: feed.description || role,
    body: blob.slice(0, 20000),
    locationRaw: location.status === "confirmed_us" ? [location.city, location.state, "United States"].filter(Boolean).join(", ") : location.evidence,
    sourceUrl: publicationUrl,
    postedAt: latest?.pubDate || at,
    email: null,
    github: links.github,
    gitlab: null,
    linkedin: links.linkedin,
    portfolio: links.website,
    resume: null,
    roleClass: "candidate",
    skillsText: skills.join(", "),
  });

  let personId = upsert.personId || existingPersonId;
  if (existingPersonId && upsert.personId && existingPersonId !== upsert.personId) {
    personId = existingPersonId;
  }
  if (personId && profileUrl) {
    db.prepare(
      `INSERT INTO person_profiles (person_id, kind, url) VALUES (?, 'substack', ?)
       ON CONFLICT(person_id, kind, url) DO NOTHING`,
    ).run(personId, profileUrl);
  }
  const existingProfile = db.prepare("SELECT id, first_discovered_at, identity_status, identity_evidence, edited, full_name, job_title, company, bio, location, links, latest_published_at, location_status, location_evidence, country, state, city FROM substack_profiles WHERE publication_id = ?").get(publicationId) as
    | {
        id: number;
        first_discovered_at: string;
        identity_status: string;
        identity_evidence: string;
        edited: string;
        full_name: string | null;
        job_title: string | null;
        company: string | null;
        bio: string | null;
        location: string | null;
        links: string | null;
        latest_published_at: string | null;
        location_status: string;
        location_evidence: string | null;
        country: string | null;
        state: string | null;
        city: string | null;
      }
    | undefined;
  const edited = new Set(String(existingProfile?.edited || "").split(",").map((item) => item.trim()).filter(Boolean));

  if (personId && links.github && !edited.has("github_url")) {
    db.prepare("UPDATE people SET github_url = COALESCE(github_url, ?) WHERE id = ?").run(normalizeGithub(links.github), personId);
  }
  if (personId && links.linkedin && !edited.has("linkedin_url")) {
    db.prepare("UPDATE people SET linkedin_url = COALESCE(linkedin_url, ?) WHERE id = ?").run(normalizeLinkedin(links.linkedin), personId);
  }
  if (personId && links.website && !isIgnoredWebsite(links.website)) {
    db.prepare("UPDATE people SET portfolio_url = COALESCE(portfolio_url, ?) WHERE id = ?").run(normalizeUrl(links.website), personId);
  }

  db.prepare(
    `INSERT INTO substack_profiles (
      person_id, username, profile_url, about_url, publication_id, full_name, job_title, company, bio, skills,
      location_status, location_evidence, country, state, city, identity_status, identity_evidence,
      latest_article_title, latest_article_url, latest_published_at, availability, first_discovered_at, last_checked_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(publication_id) DO UPDATE SET
      person_id = COALESCE(excluded.person_id, substack_profiles.person_id),
      username = COALESCE(excluded.username, substack_profiles.username),
      profile_url = COALESCE(excluded.profile_url, substack_profiles.profile_url),
      about_url = COALESCE(excluded.about_url, substack_profiles.about_url),
      full_name = COALESCE(excluded.full_name, substack_profiles.full_name),
      job_title = COALESCE(excluded.job_title, substack_profiles.job_title),
      company = COALESCE(excluded.company, substack_profiles.company),
      bio = excluded.bio,
      skills = excluded.skills,
      location_status = excluded.location_status,
      location_evidence = excluded.location_evidence,
      country = excluded.country,
      state = excluded.state,
      city = excluded.city,
      latest_article_title = excluded.latest_article_title,
      latest_article_url = excluded.latest_article_url,
      latest_published_at = excluded.latest_published_at,
      availability = COALESCE(excluded.availability, substack_profiles.availability),
      last_checked_at = excluded.last_checked_at`,
  ).run(
    personId,
    username,
    profileUrl,
    aboutUrl || null,
    publicationId,
    edited.has("full_name") ? existingProfile?.full_name || fullName : fullName,
    edited.has("job_title") ? existingProfile?.job_title || role : role,
    edited.has("company") ? existingProfile?.company || company : company,
    edited.has("bio") ? existingProfile?.bio || about.bio || feed.description || null : about.bio || feed.description || null,
    skills.join(", ") || null,
    edited.has("location") ? existingProfile?.location_status || location.status : location.status,
    edited.has("location") ? existingProfile?.location_evidence || location.evidence || null : location.evidence || null,
    edited.has("location") ? existingProfile?.country || location.country : location.country,
    edited.has("location") ? existingProfile?.state || location.state : location.state,
    edited.has("location") ? existingProfile?.city || location.city : location.city,
    existingProfile?.identity_status || "unverified",
    existingProfile?.identity_evidence || "Identity not yet verified",
    latest?.title || null,
    latest?.link || null,
    edited.has("latest_published_at") ? existingProfile?.latest_published_at || latest?.pubDate || null : latest?.pubDate || null,
    availability,
    existingProfile?.first_discovered_at || at,
    at,
  );

  const profileId = Number((db.prepare("SELECT id FROM substack_profiles WHERE publication_id = ?").get(publicationId) as { id: number }).id);
  if (edited.has("location") && existingProfile?.location) {
    db.prepare("UPDATE substack_profiles SET location = ? WHERE id = ?").run(existingProfile.location, profileId);
  }
  if (edited.has("links") && existingProfile?.links) {
    db.prepare("UPDATE substack_profiles SET links = ? WHERE id = ?").run(existingProfile.links, profileId);
  }
  saveEvidence(db, profileId, "rss", resolved.feedUrl, (feed.title || "") + " · " + (feed.description || ""));
  if (about.bio) saveEvidence(db, profileId, "about", aboutUrl, about.bio);
  if (location.evidence) saveEvidence(db, profileId, "location", aboutUrl || publicationUrl, location.evidence);
  substackLog("imported", { publicationUrl, profileId, personId, location: location.status, articles: feed.items.length });

  return {
    skipped: false as const,
    profileId,
    personId,
    publicationUrl,
    feedUrl: resolved.feedUrl,
    articles: feed.items.length,
    location: location.status,
  };
}

export async function importConfiguredFeeds(db: DatabaseSync, options: { getText?: TextGetter; checkRobots?: boolean; signal?: AbortSignal } = {}) {
  const feeds = listFeeds(db) as Array<{ id: number; input_url: string; feed_url: string; enabled: number }>;
  const results = [];
  for (const feed of feeds) {
    if (options.signal?.aborted) break;
    if (!feed.enabled) continue;
    try {
      results.push(await importSubstackSource(db, feed.feed_url || feed.input_url, { ...options, persistFeed: false }));
    } catch (error) {
      results.push({ skipped: true as const, reason: (error as Error).message, feedUrl: feed.feed_url });
    }
  }
  return results;
}

export async function reimportStoredPublications(db: DatabaseSync, options: { getText?: TextGetter; checkRobots?: boolean; signal?: AbortSignal } = {}) {
  const publications = db.prepare("SELECT publication_url, feed_url FROM substack_publications ORDER BY id").all() as Array<{
    publication_url: string;
    feed_url: string | null;
  }>;
  const results = [];
  for (const publication of publications) {
    if (options.signal?.aborted) break;
    try {
      results.push(await importSubstackSource(db, publication.feed_url || publication.publication_url, { ...options, persistFeed: false }));
    } catch (error) {
      results.push({ skipped: true as const, reason: (error as Error).message, feedUrl: publication.feed_url || publication.publication_url });
    }
  }
  return results;
}

export function resetSubstackCache() {
  feedCache.clear();
}

export { publicationFeedUrl };
