import test from "node:test";
import assert from "node:assert/strict";
import { ids, parse, us, discover, processPosts } from "./scout.ts";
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
