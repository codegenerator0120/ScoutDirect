import test from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { createApp } from "./backend/server.ts";

test("Manual people can be added, edited, and deleted, without duplicates", async () => {
  const app = createApp({ dbFile: null });
  await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + (app.address() as AddressInfo).port;
  const call = async (method: string, path: string, body?: object) => {
    const res = await fetch(base + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: (await res.json()) as any };
  };
  try {
    assert.equal((await fetch(base + "/manual/")).status, 200);
    assert.equal((await fetch(base + "/manual.js")).status, 200);
    assert.equal((await call("POST", "/api/manual/profiles", { job_title: "Engineer" })).status, 400);

    const added = await call("POST", "/api/manual/profiles", { full_name: "Casey Example", location: "Austin, TX", linkedin_url: "https://uk.linkedin.com/in/casey-example/" });
    assert.equal(added.status, 201);
    assert.equal(added.data.linkedin_url, "linkedin.com/in/casey-example");
    assert.equal(added.data.location_status, "confirmed_us");
    const again = await call("POST", "/api/manual/profiles", { full_name: "C. Example", linkedin_url: "linkedin.com/in/Casey-Example" });
    assert.equal(again.status, 409);

    const path = "/api/manual/profiles/" + added.data.id;
    assert.equal((await call("PATCH", path, { review_status: "check", email: "casey@example.com" })).status, 200);
    const listed = (await call("GET", "/api/manual?status=check")).data;
    assert.equal(listed.total, 1);
    assert.equal(listed.rows[0].email, "casey@example.com");

    assert.equal((await call("DELETE", path)).status, 200);
    assert.equal((await call("DELETE", path)).status, 404);
    assert.equal((await call("GET", "/api/manual")).data.total, 0);
  } finally {
    await new Promise<void>((resolve, reject) => app.close((error) => (error ? reject(error) : resolve())));
  }
});
