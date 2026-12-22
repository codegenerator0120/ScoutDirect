import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { openMigratedDb } from "./backend/migrate.ts";
import { createApp } from "./backend/server.ts";
import { parseJobicyProfile, parseTalentListing, classifyJobicyLocation, parseMemberSince } from "./backend/jobicy/parse.ts";
import { fetchJobicyProfiles, importJobicyProfile } from "./backend/jobicy/import.ts";
import { listJobicyProfiles, updateJobicyProfile } from "./backend/jobicy/store.ts";
import { parseJobicyUrl, isJobicySearchUrl } from "./backend/jobicy/urls.ts";
import { listPlatforms } from "./backend/connectors/registry.ts";

process.env.JOBICY_REQUEST_DELAY_MS = "0";
process.env.JOBICY_ENRICH_LIMIT = "10";
process.env.JOBICY_MAX_PAGES = "3";

const fixture = (name: string) => readFileSync(join("tests/fixtures", name), "utf8");

test("Jobicy listing and profile parsers read public HTML", () => {
  const cards = parseTalentListing(fixture("jobicy-talent.html"));
  assert.equal(cards.length, 2);
  assert.equal(cards[0].jobicyId, "130515");
  assert.equal(cards[0].fullName, "Jeremy Tang");
  assert.equal(cards[0].location, "Issaquah, United States");
  assert.equal(cards[0].jobTitle, "Senior Software Engineer");
  assert.equal(cards[0].profileUrl, "https://jobicy.com/u/id130515");
  const profile = parseJobicyProfile(fixture("jobicy-profile.html"));
  assert.equal(profile?.fullName, "Nik Nenkov");
  assert.equal(profile?.location, "Sevlievo, Bulgaria");
  assert.equal(profile?.memberSince, "2026-08-29");
  assert.equal(profile?.github, "");
  assert.equal(profile?.linkedin, "");
  assert.match(profile?.bio || "", /full-stack engineer/);
  assert.equal(parseMemberSince("Member since 29 Aug 2026"), "2026-08-29");
  assert.equal(classifyJobicyLocation("Issaquah, United States").locationStatus, "confirmed_us");
  assert.equal(classifyJobicyLocation("Sevlievo, Bulgaria").locationStatus, "outside_us");
  assert.equal(classifyJobicyLocation("Batumi, Georgia").locationStatus, "outside_us");
  assert.equal(classifyJobicyLocation("Atlanta, Georgia").locationStatus, "confirmed_us");
  assert.equal(parseJobicyUrl("https://jobicy.com/u/id76953")?.kind, "profile");
  assert.equal(isJobicySearchUrl("https://jobicy.com/search/?q=engineer"), true);
});

test("Jobicy import stores listing cards and profile details", async () => {
  const db = openMigratedDb(":memory:");
  const pages: Record<string, string> = {
    "https://jobicy.com/talent/software-engineering": fixture("jobicy-talent.html"),
    "https://jobicy.com/talent/software-engineering/page/2": "<html><body>No more</body></html>",
    "https://jobicy.com/u/id130515": fixture("jobicy-profile.html").replaceAll("id76953", "id130515").replaceAll("Nik Nenkov", "Jeremy Tang").replaceAll("Sevlievo, Bulgaria", "Issaquah, United States"),
    "https://jobicy.com/u/id130511": fixture("jobicy-profile.html").replaceAll("id76953", "id130511").replaceAll("Nik Nenkov", "Ethan Hall").replaceAll("Sevlievo, Bulgaria", "Elkhorn, United States"),
    "https://jobicy.com/u/id76953": fixture("jobicy-profile.html"),
  };
  const getText = async (url: string) => {
    if (!pages[url]) throw Error("Unexpected URL " + url);
    return pages[url];
  };
  const first = await fetchJobicyProfiles(db, { getText, maxPages: 3 });
  assert.equal(first.found, 2);
  assert.equal(first.imported, 2);
  assert.equal(listJobicyProfiles(db, { location: "all" }).total, 2);
  const jeremy = listJobicyProfiles(db, { q: "Jeremy" }).rows[0] as { id: number; location: string; github_url: string; linkedin_url: string };
  assert.equal(jeremy.location, "Issaquah, United States");
  assert.equal(jeremy.github_url, "");
  assert.equal(jeremy.linkedin_url, "");
  const saved = updateJobicyProfile(db, jeremy.id, { review_status: "check", location: "Issaquah, United States" });
  assert.equal(saved.review_status, "check");
  const imported = await importJobicyProfile(db, "https://jobicy.com/u/id76953", { getText });
  assert.equal(imported.created, true);
  assert.equal(listJobicyProfiles(db, { location: "outside_us" }).total, 1);
  const second = await fetchJobicyProfiles(db, { getText, maxPages: 3 });
  assert.equal(second.imported, 0);
  db.close();
});

test("Jobicy API endpoints", async () => {
  const app = createApp({ dbFile: ":memory:" });
  await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
  const { port } = app.address() as AddressInfo;
  const base = "http://127.0.0.1:" + port;
  try {
    assert.equal((await fetch(base + "/api/jobicy")).status, 200);
    assert.equal((await fetch(base + "/api/jobicy/profiles")).status, 200);
    assert.equal((await fetch(base + "/jobicy.js")).status, 200);
    const page = await (await fetch(base + "/jobicy/")).text();
    assert.match(page, /data-tab="jobicy">Jobicy</);
    assert.match(page, /id="jb-fetch"/);
    assert.match(page, /data-label="Candidate"/);
    assert.ok(page.indexOf('data-tab="substack"') < page.indexOf('data-tab="jobicy"'));
    assert.ok(page.indexOf('data-tab="jobicy"') < page.indexOf('data-tab="discovery"'));
    const platforms = listPlatforms().map((item) => item.id);
    assert.ok(platforms.includes("jobicy"));
    const bad = await fetch(base + "/api/jobicy/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: "https://jobicy.com/search/?q=engineer" }),
    });
    assert.equal(bad.status, 400);
  } finally {
    await new Promise<void>((resolve, reject) => app.close((error) => (error ? reject(error) : resolve())));
  }
});
