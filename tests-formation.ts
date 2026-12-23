import test from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { listFormationProfiles, updateFormationProfile } from "./backend/formation/store.ts";
import { openMigratedDb } from "./backend/migrate.ts";
import { createApp } from "./backend/server.ts";

test("Formation rows save status and edits to the chosen person only", () => {
  const db = openMigratedDb(":memory:");
  const add = db.prepare("INSERT INTO formation_profiles (formation_key, profile_url, full_name, first_discovered_at, last_checked_at) VALUES (?, ?, ?, ?, ?)");
  const at = new Date().toISOString();
  add.run("name:casey", "https://formation.dev/network/tech-mentorship", "Casey Example", at, at);
  add.run("name:robin", "https://formation.dev/network/tech-mentorship", "Robin Sample", at, at);
  updateFormationProfile(db, 1, { review_status: "check", location: "Austin, TX" });
  const rows = listFormationProfiles(db).rows as Array<Record<string, string>>;
  assert.equal(rows[0].review_status, "check");
  assert.equal(rows[0].location_status, "confirmed_us");
  assert.equal(rows[1].review_status, "none");
  assert.equal(listFormationProfiles(db, { status: "check" }).total, 1);
  db.close();
});

test("Formation has a page and list API but no fetch", async () => {
  const app = createApp({ dbFile: null });
  await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + (app.address() as AddressInfo).port;
  try {
    assert.equal((await fetch(base + "/formation/")).status, 200);
    assert.equal((await (await fetch(base + "/api/formation")).json()).total, 0);
    assert.equal((await fetch(base + "/api/formation/fetch", { method: "POST" })).status, 404);
  } finally {
    await new Promise<void>((resolve, reject) => app.close((error) => (error ? reject(error) : resolve())));
  }
});
