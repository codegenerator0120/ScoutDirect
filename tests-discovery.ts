import test from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { classifyRole, availabilityFlags, shouldKeepRole } from "./backend/lib/classify.ts";
import { extractEmails, normalizeEmail, isValidEmail } from "./backend/lib/email.ts";
import { classifyLocation } from "./backend/lib/location.ts";
import { normalizeGithub, normalizeGitlab, normalizeLinkedin } from "./backend/lib/normalize.ts";
import { classifyTechnologies } from "./backend/lib/tech.ts";
import { migrateDiscovery, openMigratedDb, backupDatabase } from "./backend/migrate.ts";
import { openDb, saveMonth } from "./backend/db.ts";
import { listPeople, statistics, upsertRawCandidate, exportPeople } from "./backend/discovery/store.ts";
import { createApp } from "./backend/server.ts";
import { bubbleConnector } from "./backend/connectors/bubble.ts";
import { golangConnector } from "./backend/connectors/golang.ts";
import { remoteConnector } from "./backend/connectors/remote.ts";
import { devtoConnector } from "./backend/connectors/devto.ts";

test("email normalization and extraction", () => {
  assert.equal(normalizeEmail("  Foo@Example.COM "), "");
  assert.equal(normalizeEmail("dev@company.io"), "dev@company.io");
  assert.equal(isValidEmail("a@b.co"), true);
  assert.deepEqual(extractEmails("Reach me at Dev@Company.io or noreply@x.com"), ["dev@company.io"]);
});

test("location classification requires explicit US signals", () => {
  assert.equal(classifyLocation("Austin, TX").classification, "explicit_us");
  assert.equal(classifyLocation("Seattle, Washington").state, "WA");
  assert.equal(classifyLocation("Toronto, Canada").classification, "non_us");
  assert.equal(classifyLocation("Available for US clients, UTC-5 overlap").classification, "probable_us");
  assert.ok(["non_us", "conflicting"].includes(classifyLocation("Berlin, Germany / US hours").classification));
});

test("role classification separates candidates and employers", () => {
  assert.equal(classifyRole("Available for hire. Open to contract work."), "candidate");
  assert.equal(classifyRole("We are hiring React engineers. Apply here."), "employer");
  assert.equal(classifyRole("Looking to hire a freelancer for Bubble."), "employer");
  assert.equal(classifyRole("Need a Bubble developer for our SaaS", "Looking for a Bubble developer"), "employer");
  assert.equal(classifyRole("I am looking for a full time Go position", "Looking for a full time Go position"), "candidate");
  assert.ok(availabilityFlags("Remote freelance contract").freelance);
  assert.equal(shouldKeepRole("employer", "hiring", "Hiring"), false);
  assert.equal(shouldKeepRole("uncertain", "Random reply without signals", "Random"), false);
  assert.equal(shouldKeepRole("uncertain", "Available for hire in Austin", "Hello"), true);
  assert.equal(shouldKeepRole("uncertain", "Location: Austin, TX\nPython engineer", "Ask HN"), true);
  assert.equal(shouldKeepRole("uncertain", "Please apply", "Looking for a Bubble developer"), false);
});

test("technology classification supports multiple categories", () => {
  const skills = classifyTechnologies("React, TypeScript, Node.js, AWS, PostgreSQL, LangChain");
  const names = skills.map((s) => s.name);
  assert.ok(names.includes("React"));
  assert.ok(names.includes("TypeScript"));
  assert.ok(names.includes("Node.js"));
  assert.ok(names.includes("AWS"));
  assert.ok(names.includes("PostgreSQL"));
  assert.ok(names.includes("LangChain"));
});

test("profile URL normalization", () => {
  assert.equal(normalizeGithub("https://github.com/FooBar/"), "github.com/FooBar");
  assert.equal(normalizeGitlab("https://gitlab.com/foo"), "gitlab.com/foo");
  assert.equal(normalizeLinkedin("https://www.linkedin.com/in/Test-User/"), "linkedin.com/in/test-user");
});

test("migration preserves legacy monthly candidates", () => {
  const dir = mkdtempSync(join(tmpdir(), "scout-mig-"));
  const file = join(dir, "scout.db");
  const legacy = openDb(file);
  saveMonth(legacy, {
    period: "2026-06",
    total: 1,
    at: "2026-06-02T00:00:00.000Z",
    rows: [{ author: "june", source: "https://news.ycombinator.com/item?id=99", location: "Austin, TX", body: "Location: Austin, TX\nPython engineer june@corp.io github.com/june", email: "june@corp.io", github: "github.com/june" }],
  });
  legacy.close();
  const db = openMigratedDb(file);
  const month = db.prepare("SELECT COUNT(*) AS n FROM candidates").get() as { n: number };
  assert.equal(month.n, 1);
  const people = listPeople(db, {});
  assert.ok(people.total >= 1);
  db.close();
});

test("duplicate prevention uses email and github", () => {
  const db = openMigratedDb(":memory:");
  const base = {
    platform: "golang" as const,
    externalId: "1",
    username: "a",
    fullName: "A",
    title: null,
    headline: null,
    body: "Available for hire in Austin, TX. React TypeScript.",
    locationRaw: "Austin, TX",
    sourceUrl: "https://example.test/1",
    postedAt: "2026-01-01",
    email: "same@corp.io",
    github: "github.com/same",
    gitlab: null,
    linkedin: null,
    portfolio: null,
    resume: null,
    roleClass: "candidate" as const,
  };
  const first = upsertRawCandidate(db, base);
  const second = upsertRawCandidate(db, { ...base, platform: "bubble", externalId: "2", sourceUrl: "https://example.test/2" });
  assert.equal(first.personId, second.personId);
  assert.equal(listPeople(db, {}).total, 1);
  const detail = listPeople(db, { platform: "bubble" });
  assert.equal(detail.total, 1);
  db.close();
});

test("export csv and json", () => {
  const db = openMigratedDb(":memory:");
  upsertRawCandidate(db, {
    platform: "devto",
    externalId: "9",
    username: "dev",
    fullName: "Dev",
    title: "Engineer",
    headline: "Engineer",
    body: "Seeking work in Denver, CO. Python Django.",
    locationRaw: "Denver, CO",
    sourceUrl: "https://dev.to/listings/9",
    postedAt: "2026-02-01",
    email: "dev@mail.io",
    github: null,
    gitlab: null,
    linkedin: null,
    portfolio: null,
    resume: null,
    roleClass: "candidate",
  });
  const json = exportPeople(db, {}, "json");
  const csv = exportPeople(db, {}, "csv");
  assert.match(json, /Denver/);
  assert.match(csv, /full_name/);
  assert.ok(statistics(db).totalUnique >= 1);
  db.close();
});

test("connectors parse empty and discourse-like payloads", async () => {
  const remote = await remoteConnector.fetchCandidates({
    getJson: async () => ({ success: true, data: { items: [], totalPages: 0, hasNextPage: false } }),
    onProgress: () => {},
  });
  assert.deepEqual(remote, []);

  const devto = await devtoConnector.fetchCandidates({
    getJson: async () => [],
    onProgress: () => {},
  });
  assert.deepEqual(devto, []);

  const golang = await golangConnector.fetchCandidates({
    maxPages: 1,
    getJson: async (url) => {
      if (url.includes("/c/")) {
        return {
          topic_list: {
            topics: [{ id: 10, title: "Available for Go contract work", slug: "available", created_at: "2026-01-01" }],
          },
        };
      }
      return {
        post_stream: {
          posts: [
            {
              id: 55,
              username: "gopher",
              name: "Gopher",
              cooked: "<p>Location: Austin, TX</p><p>Available for hire. Golang Kubernetes. gopher@corp.io</p>",
              created_at: "2026-01-02",
              post_number: 1,
            },
          ],
        },
      };
    },
  });
  assert.equal(golang.length, 1);
  assert.equal(golang[0].roleClass, "candidate");
  assert.match(golang[0].body, /Golang/);

  const bubble = await bubbleConnector.fetchCandidates({
    maxPages: 1,
    getJson: async (url) => {
      if (url.includes("/c/")) return { topic_list: { topics: [{ id: 3, title: "Freelance Bubble developer available", slug: "freelance", created_at: "2026-01-01" }] } };
      return {
        post_stream: {
          posts: [{ id: 7, username: "bub", cooked: "<p>Available for freelance Bubble and Zapier automation in Miami, FL</p>", created_at: "2026-01-03", post_number: 1 }],
        },
      };
    },
  });
  assert.equal(bubble.length, 1);
  assert.match(bubble[0].body, /Bubble/);
});

test("discovery API endpoints", async () => {
  const dir = mkdtempSync(join(tmpdir(), "scout-api-"));
  const app = createApp({ dbFile: join(dir, "app.db") });
  await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
  const { port } = app.address() as AddressInfo;
  const base = "http://127.0.0.1:" + port;
  try {
    assert.equal((await fetch(base + "/api/platforms")).status, 200);
    assert.equal((await fetch(base + "/api/sites")).status, 200);
    assert.equal((await fetch(base + "/api/hn")).status, 200);
    assert.equal((await fetch(base + "/api/elixir")).status, 200);
    assert.equal((await fetch(base + "/api/golang")).status, 200);
    assert.equal((await fetch(base + "/api/substack")).status, 200);
    assert.equal((await fetch(base + "/api/jobicy")).status, 200);
    assert.equal((await fetch(base + "/api/statistics")).status, 200);
    assert.equal((await fetch(base + "/api/candidates")).status, 200);
    assert.equal((await fetch(base + "/api/fetch/status")).status, 200);
    assert.equal((await fetch(base + "/discovery.js")).status, 200);
    const start = await fetch(base + "/api/fetch/start", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ platforms: ["devto"], maxPages: 1 }),
    });
    assert.ok([202, 409].includes(start.status));
  } finally {
    await new Promise<void>((resolve, reject) => app.close((error) => (error ? reject(error) : resolve())));
  }
});

test("backup helper writes a copy", () => {
  const dir = mkdtempSync(join(tmpdir(), "scout-bak-"));
  const file = join(dir, "scout.db");
  const db = openDb(file);
  migrateDiscovery(db);
  db.close();
  const dest = backupDatabase(file);
  assert.ok(dest && dest.includes(".bak"));
});
