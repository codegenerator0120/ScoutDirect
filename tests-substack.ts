import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { parseRss } from "./backend/lib/rss.ts";
import { normalizeUrl } from "./backend/lib/normalize.ts";
import { openMigratedDb } from "./backend/migrate.ts";
import { upsertRawCandidate, listPeople } from "./backend/discovery/store.ts";
import { createApp } from "./backend/server.ts";
import { matchKeywords, isTechnicalProfile } from "./backend/substack/keywords.ts";
import { verifySubstackLocation } from "./backend/substack/location.ts";
import { verifyIdentity } from "./backend/substack/identity.ts";
import { importSubstackSource, resetSubstackCache } from "./backend/substack/import.ts";
import { findExistingPersonId, listSubstackProfiles, exportSubstack, updateSubstackProfile } from "./backend/substack/store.ts";
import { verifySubstackProfile } from "./backend/substack/verify.ts";
import { parseAboutPage } from "./backend/substack/about.ts";
import { parseSubstackUrl, extractPublicLinks, publicationAboutUrl } from "./backend/substack/urls.ts";
import { repairCdnMergedSubstackProfiles } from "./backend/substack/store.ts";
import { fetchSubstackSearch, normalizeSearchQuery, parseProfileSearch } from "./backend/substack/search.ts";
import { listPlatforms } from "./backend/connectors/registry.ts";

process.env.SUBSTACK_REQUEST_DELAY_MS = "0";
process.env.SUBSTACK_CACHE_TTL_SECONDS = "0";

const fixture = (name: string) => readFileSync(join("tests/fixtures", name), "utf8");

function getter(map: Record<string, string>) {
  return async (url: string) => {
    const key = Object.keys(map).find((item) => url.startsWith(item) || url === item);
    if (!key) throw Error("Unexpected URL " + url);
    return map[key];
  };
}

test("RSS parsing reads Substack items and authors", () => {
  const feed = parseRss(fixture("substack-engineer.xml"));
  assert.equal(feed.title, "Lumen Engineering Notes");
  assert.equal(feed.items.length, 2);
  assert.equal(feed.items[0].author, "Casey Lumen");
  assert.match(feed.items[0].title, /Python/);
  assert.throws(() => parseRss(fixture("substack-invalid.xml")), /Invalid RSS/);
});

test("URL normalization strips tracking parameters and parses Substack sources", () => {
  assert.equal(
    normalizeUrl("https://luminousmen.substack.com/p/python-services?utm_source=rss&fbclid=abc"),
    "https://luminousmen.substack.com/p/python-services",
  );
  assert.equal(parseSubstackUrl("https://substack.com/@luminousmen").kind, "profile");
  assert.equal(parseSubstackUrl("https://luminousmen.substack.com/").feedUrl, "https://luminousmen.substack.com/feed");
  assert.equal(parseSubstackUrl("https://luminousmen.substack.com/feed").kind, "feed");
  assert.equal(parseSubstackUrl("https://luminousmen.substack.com/about").feedUrl, "https://luminousmen.substack.com/feed");
  assert.equal(publicationAboutUrl("https://luminousmen.substack.com/"), "https://luminousmen.substack.com/about");
});

test("about pages expose public author name, bio, and links", () => {
  const about = parseAboutPage(fixture("substack-about.html"));
  assert.equal(about.name, "Casey Lumen");
  assert.equal(about.handle, "luminousmen");
  assert.match(about.bio || "", /Austin, TX/);
  assert.equal(about.links.github, "https://github.com/luminousmen");
});

test("keyword matching and technical profile detection", () => {
  const hits = matchKeywords("Python TypeScript React distributed systems.");
  assert.ok(hits.includes("Python"));
  assert.ok(hits.includes("TypeScript"));
  assert.ok(hits.includes("Distributed Systems"));
  assert.equal(isTechnicalProfile("Deep dives on data engineering and distributed systems."), true);
  assert.equal(isTechnicalProfile("Software engineer writing about backend systems"), true);
  assert.equal(isTechnicalProfile("A cookbook and parenting newsletter"), false);
});

test("location verification stays unknown without explicit US evidence", () => {
  assert.equal(verifySubstackLocation("Software engineer in Austin, TX").status, "confirmed_us");
  assert.equal(verifySubstackLocation("Based in Toronto, Canada").status, "outside_us");
  assert.equal(verifySubstackLocation("Time zone PST and US hours").status, "unknown");
  assert.equal(verifySubstackLocation("Casey Lumen").status, "unknown");
  assert.equal(verifySubstackLocation("healthcare data company in Philadelphia").status, "unknown");
  assert.equal(verifySubstackLocation("compared to the US and Western Europe").status, "unknown");
  assert.equal(verifySubstackLocation("as reported by The New York Times").status, "unknown");
  assert.equal(verifySubstackLocation("spoken at DevTalks Romania").status, "unknown");
  assert.equal(verifySubstackLocation("based in India, you can opt for special pricing").status, "unknown");
  assert.equal(verifySubstackLocation("I moved back to India in 2025.").status, "outside_us");
  assert.equal(verifySubstackLocation("I moved to the US in 2016. I moved back to India in 2025.").status, "outside_us");
  assert.equal(verifySubstackLocation("Staff Software Engineer. San Francisco, CA").status, "confirmed_us");
  assert.equal(verifySubstackLocation("Staff Software Engineer. San Francisco, CA").city, "San Francisco");
});

test("identity verification does not confirm on username alone", () => {
  const weak = verifyIdentity({ fullName: "Casey Lumen", username: "luminousmen", githubUrl: "github.com/luminousmen" });
  assert.equal(weak.status, "unverified");
  const strong = verifyIdentity({
    fullName: "Casey Lumen",
    username: "luminousmen",
    bio: "GitHub: https://github.com/luminousmen LinkedIn: https://www.linkedin.com/in/luminousmen https://luminousmen.dev",
    skills: ["Python", "TypeScript"],
    githubUrl: "github.com/luminousmen",
    linkedinUrl: "linkedin.com/in/luminousmen",
    websiteUrl: "https://luminousmen.dev",
    githubName: "Casey Lumen",
    githubBio: "Python engineer",
    websiteText: "Casey Lumen software engineer",
  });
  assert.equal(strong.status, "confirmed");
  assert.equal(extractPublicLinks("no links here").github, null);
  assert.equal(extractPublicLinks("https://substackcdn.com/image/fetch/x https://luminousmen.dev").website, "https://luminousmen.dev/");
  assert.equal(
    extractPublicLinks("https://fonts.gstatic.com/s/spectral/v13/font.woff2 http://www.w3.org/2000/svg https://luminousmen.dev").website,
    "https://luminousmen.dev/",
  );
  assert.equal(extractPublicLinks("https://fonts.gstatic.com/s/spectral/v13/font.woff2 http://www.w3.org/2000/svg").website, null);
  assert.equal(extractPublicLinks("https://enable-javascript.com https://luminousmen.substack.com/about https://luminousmen.dev").website, "https://luminousmen.dev/");
});

test("Substack font and SVG URLs do not merge profiles or review status", async () => {
  resetSubstackCache();
  const db = openMigratedDb(":memory:");
  const about = (name: string, handle: string) =>
    `<html><head><link rel="preload" href="https://fonts.gstatic.com/s/spectral/v13/font.woff2" as="font"><svg xmlns="http://www.w3.org/2000/svg"></svg></head><body><script>window._preloads = {"people":[{"name":"${name}","bio":"Software engineer writing about backend systems.","handle":"${handle}"}]}</script><h1>About</h1><p>Software engineer writing about backend systems.</p></body></html>`;
  const feed = (host: string, title: string) =>
    `<?xml version="1.0"?><rss version="2.0"><channel><title>${title}</title><link>https://${host}</link><description>Software engineer writing about backend systems and APIs.</description><item><title>API notes</title><link>https://${host}/p/api</link><guid>${host}-1</guid><pubDate>Mon, 21 Dec 2026 12:00:00 GMT</pubDate><description>Backend engineering notes.</description></item></channel></rss>`;
  const getText = getter({
    "https://one.substack.com/feed": feed("one.substack.com", "One Notes"),
    "https://one.substack.com/about": about("Casey One", "one"),
    "https://two.substack.com/feed": feed("two.substack.com", "Two Notes"),
    "https://two.substack.com/about": about("Casey Two", "two"),
  });
  await importSubstackSource(db, "https://one.substack.com/", { getText, checkRobots: false });
  await importSubstackSource(db, "https://two.substack.com/", { getText, checkRobots: false });
  const first = listSubstackProfiles(db, { location: "all" }).rows as Array<{ id: number; person_id?: number; portfolio_url?: string | null; username?: string | null }>;
  assert.equal(first.length, 2);
  assert.notEqual(first[0].person_id, first[1].person_id);
  assert.equal(first[0].portfolio_url || null, null);
  const one = first.find((row) => row.username === "one");
  const two = first.find((row) => row.username === "two");
  assert.ok(one && two);
  updateSubstackProfile(db, one.id, { review_status: "check", github_url: "github.com/casey-one", email: "casey@one.dev" });
  await importSubstackSource(db, "https://one.substack.com/", { getText, checkRobots: false });
  await importSubstackSource(db, "https://two.substack.com/", { getText, checkRobots: false });
  const again = listSubstackProfiles(db, { location: "all" }).rows as Array<{
    id: number;
    person_id?: number;
    review_status?: string;
    github_url?: string | null;
    email?: string | null;
    full_name?: string | null;
  }>;
  assert.equal(again.length, 2);
  assert.notEqual(again[0].person_id, again[1].person_id);
  const edited = again.find((row) => row.id === one.id);
  const other = again.find((row) => row.id === two.id);
  assert.equal(edited?.review_status, "check");
  assert.equal(edited?.github_url, "github.com/casey-one");
  assert.equal(edited?.email, "casey@one.dev");
  assert.equal(other?.review_status || "none", "none");
  assert.equal(other?.github_url || null, null);
  assert.equal(other?.email || null, null);
  assert.equal(other?.full_name, "Casey Two");
  db.close();
});

test("Substack CDN websites do not merge different publications", async () => {
  resetSubstackCache();
  const db = openMigratedDb(":memory:");
  const about = (name: string, handle: string) =>
    `<html><body><img src="https://substackcdn.com/image/fetch/x"><script>window._preloads = {"people":[{"name":"${name}","bio":"Software engineer writing about backend systems.","handle":"${handle}"}]}</script><h1>About</h1><p>Software engineer writing about backend systems.</p></body></html>`;
  const feed = (host: string, title: string) =>
    `<?xml version="1.0"?><rss version="2.0"><channel><title>${title}</title><link>https://${host}</link><description>Software engineer writing about backend systems and APIs.</description><item><title>API notes</title><link>https://${host}/p/api</link><guid>${host}-1</guid><pubDate>Mon, 21 Dec 2026 12:00:00 GMT</pubDate><description>Backend engineering notes.</description></item></channel></rss>`;
  const getText = getter({
    "https://one.substack.com/feed": feed("one.substack.com", "One Notes"),
    "https://one.substack.com/about": about("Casey One", "one"),
    "https://two.substack.com/feed": feed("two.substack.com", "Two Notes"),
    "https://two.substack.com/about": about("Casey Two", "two"),
  });
  await importSubstackSource(db, "https://one.substack.com/", { getText, checkRobots: false });
  await importSubstackSource(db, "https://two.substack.com/", { getText, checkRobots: false });
  const rows = listSubstackProfiles(db, { location: "all" }).rows as Array<{ person_id?: number; linkedin_url?: string | null; portfolio_url?: string | null }>;
  assert.equal(rows.length, 2);
  assert.notEqual(rows[0].person_id, rows[1].person_id);
  assert.equal(rows[0].portfolio_url || null, null);
  db.prepare("UPDATE people SET portfolio_url = 'https://substackcdn.com/', linkedin_url = 'linkedin.com/in/shared'").run();
  db.prepare("UPDATE substack_profiles SET person_id = (SELECT MIN(person_id) FROM substack_profiles)").run();
  const mergedId = (listSubstackProfiles(db, { location: "all" }).rows[0] as { id: number }).id;
  updateSubstackProfile(db, mergedId, { review_status: "check", email: "casey@one.dev" });
  const repaired = repairCdnMergedSubstackProfiles(db);
  assert.equal(repaired.split, 1);
  const after = listSubstackProfiles(db, { location: "all" }).rows as Array<{
    id: number;
    person_id?: number;
    linkedin_url?: string | null;
    review_status?: string;
    email?: string | null;
  }>;
  assert.notEqual(after[0].person_id, after[1].person_id);
  assert.equal(after.filter((row) => row.linkedin_url === "linkedin.com/in/shared").length, 0);
  const kept = after.find((row) => row.id === mergedId);
  const splitRow = after.find((row) => row.id !== mergedId);
  assert.equal(kept?.review_status, "check");
  assert.equal(kept?.email, "casey@one.dev");
  assert.equal(splitRow?.review_status || "none", "none");
  assert.equal(splitRow?.email || null, null);
  db.close();
});

test("Substack import stores profiles, skips nontechnical feeds, and avoids duplicates", async () => {
  resetSubstackCache();
  const db = openMigratedDb(":memory:");
  const getText = getter({
    "https://luminousmen.substack.com/feed": fixture("substack-engineer.xml"),
    "https://luminousmen.substack.com/about": fixture("substack-about.html"),
    "https://sundayrecipes.substack.com/feed": fixture("substack-nontechnical.xml"),
    "https://systemsweekly.substack.com/feed": fixture("substack-unknown.xml"),
    "https://substack.com/@luminousmen": fixture("substack-profile.html"),
  });

  const first = await importSubstackSource(db, "https://luminousmen.substack.com/", { getText, checkRobots: false });
  assert.equal(first.skipped, false);
  const imported = listSubstackProfiles(db, { location: "all" }).rows[0] as { id: number; about_url?: string; full_name?: string; review_status?: string };
  assert.equal(imported.about_url, "https://luminousmen.substack.com/about");
  assert.equal(imported.full_name, "Casey Lumen");
  assert.equal(imported.review_status || "none", "none");
  assert.equal(updateSubstackProfile(db, imported.id, { review_status: "check" }).review_status, "check");
  assert.equal((listSubstackProfiles(db, { location: "all" }).rows[0] as { review_status?: string }).review_status, "check");
  assert.equal(updateSubstackProfile(db, imported.id, { full_name: "Casey Edited", location: "Austin, TX", email: "casey@example.com" }).full_name, "Casey Edited");
  const edited = listSubstackProfiles(db, { location: "all" }).rows[0] as { full_name?: string; location?: string; email?: string };
  assert.equal(edited.full_name, "Casey Edited");
  assert.equal(edited.location, "Austin, TX");
  assert.equal(edited.email, "casey@example.com");
  const second = await importSubstackSource(db, "https://luminousmen.substack.com/feed", { getText, checkRobots: false });
  assert.equal(second.skipped, false);
  assert.equal(listSubstackProfiles(db, { location: "all" }).total, 1);
  assert.equal((listSubstackProfiles(db, { location: "all" }).rows[0] as { full_name?: string }).full_name, "Casey Edited");

  const unknown = await importSubstackSource(db, "https://systemsweekly.substack.com/feed", { getText, checkRobots: false });
  assert.equal(unknown.skipped, false);
  assert.equal(listSubstackProfiles(db, { location: "confirmed_us" }).total, 1);
  assert.equal(listSubstackProfiles(db, { location: "unknown" }).total, 1);

  const skipped = await importSubstackSource(db, "https://sundayrecipes.substack.com/", { getText, checkRobots: false });
  assert.equal(skipped.skipped, true);

  const profile = await importSubstackSource(db, "https://substack.com/@luminousmen", { getText, checkRobots: false });
  assert.equal(profile.skipped, false);
  assert.equal(listSubstackProfiles(db, { location: "all" }).total, 2);

  db.prepare("UPDATE substack_profiles SET latest_published_at = ? WHERE username = ?").run(new Date().toISOString(), "luminousmen");
  db.prepare("UPDATE substack_profiles SET latest_published_at = ? WHERE username = ?").run("2020-01-01T00:00:00.000Z", "systemsweekly");
  assert.equal(listSubstackProfiles(db, { location: "all", activity: "24h" }).total, 1);
  assert.equal(listSubstackProfiles(db, { location: "all", activity: "all" }).total, 2);

  const csv = exportSubstack(db, { location: "all" }, "csv");
  const json = exportSubstack(db, { location: "all" }, "json");
  const xlsx = exportSubstack(db, { location: "all" }, "xlsx");
  assert.match(csv, /location_status/);
  assert.match(json, /Confirmed|confirmed_us|Austin/);
  assert.match(xlsx, /Workbook/);
  db.close();
});

test("duplicate detection associates an existing GitHub person without merging by name", async () => {
  resetSubstackCache();
  const db = openMigratedDb(":memory:");
  const existing = upsertRawCandidate(db, {
    platform: "hackernews",
    externalId: "hn-1",
    username: "casey",
    fullName: "Casey Lumen",
    title: "Software Engineer",
    headline: "Software Engineer",
    body: "Available for hire in Austin, TX. Python. github.com/luminousmen",
    locationRaw: "Austin, TX",
    sourceUrl: "https://news.ycombinator.com/item?id=1",
    postedAt: "2026-12-01",
    email: null,
    github: "github.com/luminousmen",
    gitlab: null,
    linkedin: null,
    portfolio: null,
    resume: null,
    roleClass: "candidate",
  });
  const getText = getter({
    "https://luminousmen.substack.com/feed": fixture("substack-engineer.xml"),
    "https://luminousmen.substack.com/about": fixture("substack-about.html"),
  });
  const imported = await importSubstackSource(db, "https://luminousmen.substack.com/feed", { getText, checkRobots: false });
  assert.equal(imported.skipped, false);
  assert.equal(imported.personId, existing.personId);
  assert.equal(listPeople(db, {}).total, 1);
  assert.equal(
    findExistingPersonId(db, { github: "github.com/luminousmen", publicationUrl: "https://luminousmen.substack.com/" }),
    existing.personId,
  );

  upsertRawCandidate(db, {
    platform: "devto",
    externalId: "other",
    username: "other",
    fullName: "Casey Lumen",
    title: "Engineer",
    headline: "Engineer",
    body: "Software engineer in Seattle, WA. React.",
    locationRaw: "Seattle, WA",
    sourceUrl: "https://dev.to/listings/2",
    postedAt: "2026-12-02",
    email: null,
    github: "github.com/othercasey",
    gitlab: null,
    linkedin: null,
    portfolio: null,
    resume: null,
    roleClass: "candidate",
  });
  assert.equal(listPeople(db, {}).total, 2);
  db.close();
});

test("professional verification updates identity status from public evidence", async () => {
  resetSubstackCache();
  const db = openMigratedDb(":memory:");
  const getText = getter({
    "https://luminousmen.substack.com/feed": fixture("substack-engineer.xml"),
    "https://luminousmen.substack.com/about": fixture("substack-about.html"),
    "https://luminousmen.dev": "<html><body>Casey Lumen software engineer in Austin, TX. Python TypeScript.</body></html>",
  });
  const imported = await importSubstackSource(db, "https://luminousmen.substack.com/feed", { getText, checkRobots: false });
  assert.equal(imported.skipped, false);
  const verified = await verifySubstackProfile(db, imported.profileId!, {
    checkRobots: false,
    getText,
    getJson: async (url: string) => {
      if (url.includes("/users/luminousmen/social_accounts")) return [{ url: "https://www.linkedin.com/in/luminousmen" }];
      if (url.includes("/users/luminousmen/repos")) return [{ name: "svc", language: "Python", fork: false, archived: false, pushed_at: "2026-12-01" }];
      if (url.includes("/users/luminousmen")) return { type: "User", login: "luminousmen", name: "Casey Lumen", bio: "Python engineer", location: "Austin, TX", company: null, blog: "https://luminousmen.dev", created_at: "2020-01-01", public_repos: 4 };
      throw Error("Unexpected GitHub URL " + url);
    },
  });
  assert.equal((verified?.profile as any).identity_status, "confirmed");
  db.close();
});

test("invalid feeds surface errors and existing platforms remain registered", async () => {
  resetSubstackCache();
  const db = openMigratedDb(":memory:");
  await assert.rejects(
    () =>
      importSubstackSource(db, "https://broken.substack.com/feed", {
        checkRobots: false,
        getText: async () => fixture("substack-invalid.xml"),
      }),
    /Invalid RSS/,
  );
  const platforms = listPlatforms().map((item) => item.id);
  assert.ok(platforms.includes("hackernews"));
  assert.ok(platforms.includes("substack"));
  db.close();
});

test("profile search imports new Substack profiles and skips ones already stored", async () => {
  resetSubstackCache();
  const parsed = parseProfileSearch(JSON.parse(fixture("substack-profile-search.json")));
  assert.equal(parsed.results[0].handle, "luminousmen");
  assert.equal(parsed.results[0].publicationUrl, "https://luminousmen.substack.com/");
  assert.equal(normalizeSearchQuery("https://substack.com/search/software%20engineer?searching=profile"), "software engineer");
  const db = openMigratedDb(":memory:");
  const getText = getter({
    "https://substack.com/api/v1/profile/search": fixture("substack-profile-search.json"),
    "https://luminousmen.substack.com/feed": fixture("substack-engineer.xml"),
    "https://luminousmen.substack.com/about": fixture("substack-about.html"),
  });
  const first = await fetchSubstackSearch(db, "software engineer", { getText, checkRobots: false });
  assert.equal(first.imported, 1);
  assert.equal(listSubstackProfiles(db, { location: "all" }).total, 1);
  const second = await fetchSubstackSearch(db, "https://substack.com/search/software%20engineer?searching=profile", { getText, checkRobots: false });
  assert.equal(second.imported, 0);
  assert.equal(listSubstackProfiles(db, { location: "all" }).total, 1);
  db.close();
});

test("Substack API endpoints", async () => {
  const app = createApp({ dbFile: ":memory:" });
  await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
  const { port } = app.address() as AddressInfo;
  const base = "http://127.0.0.1:" + port;
  try {
    assert.equal((await fetch(base + "/api/substack/feeds")).status, 200);
    assert.equal((await fetch(base + "/api/substack/profiles")).status, 200);
    assert.equal((await fetch(base + "/api/substack")).status, 200);
    assert.equal((await fetch(base + "/api/sites")).status, 200);
    assert.equal((await fetch(base + "/substack.js")).status, 200);
    assert.match(await (await fetch(base + "/substack/")).text(), /data-label="Candidate"/);
    assert.match(await (await fetch(base + "/substack/")).text(), /id="ss-fetch"/);
    const missingQuery = await fetch(base + "/api/substack/search", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(missingQuery.status, 400);
    const bad = await fetch(base + "/api/substack/feeds", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(bad.status, 400);
  } finally {
    await new Promise<void>((resolve, reject) => app.close((error) => (error ? reject(error) : resolve())));
  }
});
