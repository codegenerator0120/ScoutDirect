import test from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analyzePage, findLinks, ids, parse, us, discover, discoverMonth, processPosts } from "./backend/scout.ts";
import { clearEdits, mergeMonth, openDb, profileLinks, readMonth, readReviewMonth, resetStatus, saveMonth, updateCandidate } from "./backend/db.ts";
import { createApp } from "./backend/server.ts";
const post = {
  author: "tester",
  id: "52",
  date: "2026-12-01",
  text: 'Location: Chicago, IL<p>Python engineer<p>test+hn@gmail.com <a href="https://github.com/Foo">Code</a> linkedin.com/in/FoO/',
};
test("profile columns use the full link", () => {
  assert.equal(profileLinks("github", "richdeu"), "github.com/richdeu");
  assert.equal(profileLinks("github", "https://github.com/richdeu/"), "github.com/richdeu");
  assert.equal(profileLinks("linkedin", "richdieu-max"), "linkedin.com/in/richdieu-max");
  assert.equal(profileLinks("linkedin", "https://www.linkedin.com/in/richdieu-max/"), "linkedin.com/in/richdieu-max");
});
test("exact normalized identifiers", () => {
  assert.deepEqual(ids("upwork.com/freelancers/~01a8dd7c357a2322ff?ref=abc"), [
    "upwork:01a8dd7c357a2322ff",
  ]);
  assert.deepEqual(ids("HTTPS://WWW.LinkedIn.com/in/A-Test/?utm=xyz"), [
    "linkedin:a-test",
  ]);
  assert.deepEqual(ids("notgithub.com/abc"), []);
  assert.deepEqual(parse(post.text).keys.sort(), [
    "email:test+hn@gmail.com",
    "github:foo",
    "linkedin:foo",
  ]);
});
test("resume and portfolio links are classified", () => {
  assert.deepEqual(
    findLinks("Resume: https://example.com/engineering-resume\nPortfolio: https://example.com/work\nhttps://github.com/foo\nhttps://notes.example.com/blog"),
    [
      { kind: "resume", url: "https://example.com/engineering-resume" },
      { kind: "portfolio", url: "https://example.com/work" },
      { kind: "other", url: "https://notes.example.com/blog" },
    ],
  );
});
test("page analysis reads the title and resume signals", () => {
  const page = analyzePage("<title>Jane Resume</title><script>hidden@secret.test</script><p>Experience in TypeScript. Email jane.doe@fastmail.com</p>");
  assert.match(page.note, /Jane Resume/);
  assert.match(page.note, /experience/i);
  assert.deepEqual(page.emails, ["jane.doe@fastmail.com"]);
});
test("US filter uses location field", () => {
  assert.equal(us(parse(post.text).location), true);
  assert.equal(
    us(parse("Location: Toronto, Canada<p>Remote: US").location),
    false,
  );
  assert.equal(us("Austin, TX"), true);
});
test("same and conflicting LinkedIn links", async () => {
  for (const name of ["foo", "bar"]) {
    const [r, s] = await processPosts(
      [post, post],
      async (url) =>
        url.endsWith("accounts")
          ? [{ url: "https://linkedin.com/in/" + name }]
          : url.includes("repos?")
            ? []
            : { type: "User", login: "foo", public_repos: 2 },
      3,
    );
    assert.equal(r.li.startsWith("Same"), name === "foo");
    assert.equal(s.status, "Repeated in run");
  }
});
test("a chosen month loads that hiring thread", async () => {
  const rows = await discoverMonth(async (url) => {
    if (url.includes("search_by_date")) assert.match(url, /created_at_i%3E1717200000%2Ccreated_at_i%3C1719792000/);
    return url.includes("search_by_date")
      ? { hits: [{ title: "Ask HN: Who wants to be hired? (June 2024)", objectID: 9, created_at: "2024-06-01T00:00:00.000Z" }] }
      : { children: [{ author: "june", id: 3, text: "Location: Austin, TX<p>Engineer", created_at: "2024-06-02T00:00:00.000Z" }] };
  }, 2024, 6);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].author, "june");
});
test("direct comments only", async () => {
  const rows = await discover(
    async (url) =>
      url.includes("search_by_date")
        ? { hits: [{ title: "Who wants to be hired?", objectID: 1 }] }
        : { children: [{ ...post, created_at: post.date, children: [post] }] },
    1,
  );
  assert.equal(rows.length, 1);
});
test("quota exhaustion marks remaining checks incomplete", async () => {
  let calls = 0;
  const [r, s] = await processPosts(
    [
      post,
      {
        ...post,
        author: "other",
        text: "Location: Denver, CO<p>Developer github.com/second",
      },
    ],
    async () => {
      calls++;
      throw Error("GitHub quota exhausted");
    },
    10,
  );
  assert.equal(calls, 1);
  assert.match(r.gh, /quota/);
  assert.match(s.gh, /quota/);
});

async function withServer(app: Server, fn: (base: string) => Promise<void>) {
  await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
  const { port } = app.address() as AddressInfo;
  try {
    await fn("http://127.0.0.1:" + port);
  } finally {
    await new Promise<void>((resolve, reject) => app.close((err) => (err ? reject(err) : resolve())));
  }
}

test("the page reads a saved month and does not scan", async () => {
  const dir = mkdtempSync(join(tmpdir(), "scout-"));
  const dbFile = join(dir, "scout.db");
  const db = openDb(dbFile);
  saveMonth(db, {
    period: "2026-06",
    total: 4,
    at: "2026-06-03T00:00:00.000Z",
    rows: [{ author: "june", date: "2026-06-02", status: "Review", body: "Location: Austin, TX" }],
  });
  db.close();
  await withServer(createApp({ dbFile }), async (base) => {
    const home = await fetch(base + "/", { redirect: "manual" });
    assert.equal(home.status, 302);
    assert.equal(home.headers.get("location"), "/hn/2026/june/");
    const homePage = await fetch(base + "/");
    assert.equal(homePage.status, 200);
    assert.match(await homePage.text(), /Export CSV/);
    assert.equal((await fetch(base + "/styles.css")).status, 200);
    assert.equal((await fetch(base + "/app.js")).status, 200);
    const status = await (await fetch(base + "/api/status")).json();
    assert.equal(status.running, false);
    assert.deepEqual(status.periods, ["2026-06"]);
    const report = await (await fetch(base + "/api/2026/june")).json();
    assert.equal(report.rows[0].author, "june");
    assert.equal(report.rows[0].position, 0);
    assert.equal(report.rows[0].body, "Location: Austin, TX");
    const legacy = await fetch(base + "/2026/june/", { redirect: "manual" });
    assert.equal(legacy.status, 302);
    assert.equal(legacy.headers.get("location"), "/hn/2026/june/");
    assert.equal((await fetch(base + "/hn/2026/june/")).status, 200);
    const hnPage = await (await fetch(base + "/hn/2026/june/")).text();
    assert.match(hnPage, /Export CSV/);
    assert.match(hnPage, /id="goto"/);
    assert.match(hnPage, /id="goto-no"/);
    assert.match(hnPage, /data-tab="review">HN</);
    assert.ok(hnPage.indexOf('data-tab="substack"') < hnPage.indexOf('data-tab="jobicy"'));
    assert.ok(hnPage.indexOf('data-tab="jobicy"') < hnPage.indexOf('data-tab="discovery"'));
    assert.equal((await fetch(base + "/substack/")).status, 200);
    assert.equal((await fetch(base + "/jobicy/")).status, 200);
    assert.equal((await fetch(base + "/discovery/")).status, 200);
    assert.equal((await fetch(base + "/elixir/")).status, 200);
    assert.equal((await (await fetch(base + "/api/hn/2026/june")).json()).rows[0].author, "june");
    const saved = await fetch(base + "/api/2026/june/candidate", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ position: 0, location: "Austin, TX" }),
    });
    assert.equal(saved.status, 200);
    const linked = await fetch(base + "/api/2026/june/candidate", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ position: 0, github: "richdeu", linkedin: "richdieu-max" }),
    });
    const linkedBody = await linked.json();
    assert.equal(linkedBody.github, "github.com/richdeu");
    assert.equal(linkedBody.linkedin, "linkedin.com/in/richdieu-max");
    const again = await (await fetch(base + "/api/2026/june/")).json();
    assert.equal(again.rows[0].location, "Austin, TX");
    const missing = await fetch(base + "/api/2026/june/candidate", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ position: 4, location: "Nope" }),
    });
    assert.equal(missing.status, 404);
    assert.equal((await fetch(base + "/api/2026/january")).status, 404);
    assert.equal((await fetch(base + "/api/report?period=2026-06")).status, 200);
    assert.equal((await fetch(base + "/api/scan", { method: "POST" })).status, 404);
  });
});

test("fetch keeps edited cells and adds only new candidates", () => {
  const dir = mkdtempSync(join(tmpdir(), "scout-"));
  const db = openDb(join(dir, "scout.db"));
  saveMonth(db, {
    period: "2026-06",
    total: 2,
    at: "2026-06-03T00:00:00.000Z",
    rows: [
      { author: "june", source: "https://news.ycombinator.com/item?id=1", location: "Austin, TX", email: "old@example.com", body: "old" },
      { author: "stay", source: "https://news.ycombinator.com/item?id=2", location: "Boston, MA", body: "same" },
    ],
  });
  updateCandidate(db, "2026-06", 0, { location: "Edited, TX", status: "reject" });
  const merged = mergeMonth(db, {
    period: "2026-06",
    total: 8,
    at: "2026-06-05T00:00:00.000Z",
    rows: [
      { author: "june", source: "https://news.ycombinator.com/item?id=1", location: "Dallas, TX", email: "new@example.com", body: "rewritten" },
      { author: "stay", source: "https://news.ycombinator.com/item?id=2", location: "Boston, MA", body: "same" },
      { author: "maya", source: "https://news.ycombinator.com/item?id=3", location: "Denver, CO", body: "new post" },
    ],
  });
  assert.deepEqual(merged, { added: 1, updated: 1, kept: 1 });
  const month = readMonth(db, "2026-06");
  assert.equal(month?.rows.find((row) => row.author === "june")?.location, "Edited, TX");
  assert.equal(month?.rows.find((row) => row.author === "june")?.status, "reject");
  assert.equal(month?.rows.find((row) => row.author === "june")?.email, "new@example.com");
  assert.equal(month?.rows.find((row) => row.author === "june")?.body, "rewritten");
  assert.equal(month?.rows.find((row) => row.author === "stay")?.location, "Boston, MA");
  assert.equal(month?.rows.find((row) => row.source.endsWith("3"))?.author, "maya");
  assert.equal(month?.rows.find((row) => row.source.endsWith("3"))?.status, "none");
  db.close();
});

test("reject is saved and reset lets a refetch replace edited cells", () => {
  const dir = mkdtempSync(join(tmpdir(), "scout-"));
  const db = openDb(join(dir, "scout.db"));
  saveMonth(db, {
    period: "2026-06",
    total: 1,
    at: "2026-06-03T00:00:00.000Z",
    rows: [{ author: "june", source: "https://news.ycombinator.com/item?id=1", location: "Austin, TX" }],
  });
  updateCandidate(db, "2026-06", 0, { location: "Edited, TX", status: "reject" });
  assert.throws(() => updateCandidate(db, "2026-06", 0, { status: "maybe" }), /Invalid status/);
  clearEdits(db, "2026-06");
  resetStatus(db, "2026-06");
  mergeMonth(db, {
    period: "2026-06",
    total: 1,
    at: "2026-06-05T00:00:00.000Z",
    rows: [{ author: "june", source: "https://news.ycombinator.com/item?id=1", location: "Dallas, TX" }],
  });
  const row = readMonth(db, "2026-06")?.rows[0];
  assert.equal(row?.location, "Dallas, TX");
  assert.equal(row?.status, "none");
  db.close();
});

test("review marks earlier posts from the same profile as repeat", () => {
  const dir = mkdtempSync(join(tmpdir(), "scout-"));
  const db = openDb(join(dir, "scout.db"));
  saveMonth(db, {
    period: "2026-05",
    total: 2,
    at: "2026-05-03T00:00:00.000Z",
    rows: [
      { author: "repeat", source: "https://news.ycombinator.com/item?id=1", email: "repeat@example.com", github: "github.com/repeat", date: "2026-05-02" },
      { author: "only-may", source: "https://news.ycombinator.com/item?id=2", date: "2026-05-03" },
    ],
  });
  saveMonth(db, {
    period: "2026-06",
    total: 2,
    at: "2026-06-03T00:00:00.000Z",
    rows: [
      { author: "repeat", source: "https://news.ycombinator.com/item?id=3", email: "repeat@example.com", github: "github.com/repeat", date: "2026-06-02" },
      { author: "alias", source: "https://news.ycombinator.com/item?id=4", email: "repeat@example.com", date: "2026-06-03" },
    ],
  });
  const may = readReviewMonth(db, "2026-05");
  const june = readReviewMonth(db, "2026-06");
  assert.equal(may?.rows.find((row) => row.author === "repeat")?.status, "repeat");
  assert.equal(may?.rows.find((row) => row.author === "repeat")?.repeatPost, true);
  assert.equal(may?.rows.find((row) => row.author === "repeat")?.later, "2026-06");
  assert.equal(may?.rows.find((row) => row.author === "only-may")?.status, "none");
  assert.equal(june?.rows.find((row) => row.author === "repeat")?.status, "repeat");
  assert.equal(june?.rows.find((row) => row.author === "alias")?.status, "none");
  assert.equal(june?.rows.find((row) => row.author === "alias")?.prior, "2026-05");
  updateCandidate(db, "2026-05", 0, { status: "reject" });
  const reviewed = readReviewMonth(db, "2026-05")?.rows.find((row) => row.author === "repeat");
  assert.equal(reviewed?.status, "reject");
  assert.equal(reviewed?.repeatPost, true);
  db.close();
});
