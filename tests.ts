import test from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { analyzePage, findLinks, ids, parse, us, discover, discoverMonth, processPosts } from "./backend/scout.ts";
import { createApp } from "./backend/server.ts";
const post = {
  author: "tester",
  id: "52",
  date: "2026-12-01",
  text: 'Location: Chicago, IL<p>Python engineer<p>test+hn@gmail.com <a href="https://github.com/Foo">Code</a> linkedin.com/in/FoO/',
};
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

test("service runs a demo scan and serves the report", async () => {
  await withServer(createApp({ reportFile: null }), async (base) => {
    const home = await fetch(base + "/");
    assert.equal(home.status, 200);
    assert.match(await home.text(), /Run scan/);
    assert.equal((await fetch(base + "/styles.css")).status, 200);
    assert.equal((await fetch(base + "/app.js")).status, 200);
    const empty = await fetch(base + "/api/report");
    assert.equal(empty.status, 404);
    const started = await fetch(base + "/api/scan", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ demo: true }),
    });
    assert.equal(started.status, 202);
    let status: { running: boolean; candidates: number; demo: boolean; hasReport: boolean };
    do {
      status = await (await fetch(base + "/api/status")).json();
    } while (status.running);
    assert.equal(status.demo, true);
    assert.equal(status.candidates, 3);
    assert.equal(status.hasReport, true);
    const report = await (await fetch(base + "/api/report")).json();
    assert.equal(report.rows[0].author, "sample-a");
  });
});

test("service rejects a second scan and a bad month count", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const app = createApp({
    reportFile: null,
    scan: async () => {
      await gate;
      return { demo: false, rows: [], total: 0, at: "2026-12-15T00:00:00.000Z" };
    },
  });
  await withServer(app, async (base) => {
    const first = await fetch(base + "/api/scan", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    assert.equal(first.status, 202);
    const second = await fetch(base + "/api/scan", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    assert.equal(second.status, 409);
    release();
    const bad = await fetch(base + "/api/scan", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ months: 30 }),
    });
    assert.equal(bad.status, 400);
    const year = await fetch(base + "/api/scan", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ year: 1999, month: 6 }),
    });
    assert.equal(year.status, 400);
  });
});
test("a saved month is returned without scanning again", async () => {
  let calls = 0;
  const app = createApp({
    reportFile: null,
    scan: async (options) => {
      calls++;
      assert.equal(options.year, 2024);
      assert.equal(options.month, 6);
      return { demo: false, rows: [{ author: "june", date: "2024-06-02", body: "", status: "Review" } as never], total: 4, at: "2024-06-03T00:00:00.000Z", period: "2024-06" };
    },
  });
  await withServer(app, async (base) => {
    const started = await fetch(base + "/api/scan", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ year: 2024, month: 6 }),
    });
    assert.equal(started.status, 202);
    let status: { running: boolean };
    do {
      status = await (await fetch(base + "/api/status")).json();
    } while (status.running);
    const again = await fetch(base + "/api/scan", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ year: 2024, month: 6 }),
    });
    assert.equal(again.status, 200);
    assert.equal((await again.json()).rows[0].author, "june");
    assert.equal(calls, 1);
    const missing = await fetch(base + "/api/report?period=2020-01");
    assert.equal(missing.status, 404);
  });
});
