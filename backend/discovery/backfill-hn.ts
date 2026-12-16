import type { DatabaseSync } from "node:sqlite";
import type { RawCandidate } from "../connectors/types.ts";
import { upsertRawCandidate } from "./store.ts";

/** Import existing monthly HN review rows into the multi-platform people tables without deleting them. */
export function backfillHnCandidates(db: DatabaseSync) {
  const rows = db.prepare("SELECT * FROM candidates").all() as Record<string, string | number>[];
  let saved = 0;
  for (const row of rows) {
    const source = String(row.source || "");
    const externalId = source.match(/[?&]id=(\d+)/)?.[1] || String(row.period) + ":" + row.position;
    const raw: RawCandidate = {
      platform: "hackernews",
      externalId,
      username: String(row.author || "") || null,
      fullName: null,
      title: null,
      headline: null,
      body: String(row.body || ""),
      locationRaw: String(row.location || "") || null,
      sourceUrl: source || "https://news.ycombinator.com/",
      postedAt: String(row.date || "") || null,
      email: String(row.email || "") || null,
      github: String(row.github || "") || null,
      gitlab: null,
      linkedin: String(row.linkedin || "") || null,
      portfolio: null,
      resume: null,
      roleClass: "candidate",
    };
    const result = upsertRawCandidate(db, raw);
    if (!result.skipped) saved += 1;
  }
  return { total: rows.length, saved };
}
