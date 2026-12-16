import type { DatabaseSync } from "node:sqlite";
import { classifyRole, shouldKeepRole } from "../lib/classify.ts";

/** Remove people whose stored sources look like employer/agency posts. */
export function cleanupNonCandidates(db: DatabaseSync) {
  const rows = db
    .prepare(
      `SELECT s.id AS source_id, s.person_id, s.body, s.role_class, COALESCE(p.job_title, '') AS title
       FROM person_sources s
       JOIN people p ON p.id = s.person_id`,
    )
    .all() as Array<{ source_id: number; person_id: number; body: string; role_class: string; title: string }>;

  const dropSourceIds: number[] = [];
  for (const row of rows) {
    const role = classifyRole(row.body || "", row.title || "");
    if (!shouldKeepRole(role, row.body || "", row.title || "")) dropSourceIds.push(row.source_id);
  }

  let removedSources = 0;
  db.exec("BEGIN");
  try {
    for (const id of dropSourceIds) {
      db.prepare("DELETE FROM person_sources WHERE id = ?").run(id);
      removedSources += 1;
    }
    const orphans = db
      .prepare(`SELECT id FROM people WHERE NOT EXISTS (SELECT 1 FROM person_sources s WHERE s.person_id = people.id)`)
      .all() as Array<{ id: number }>;
    for (const orphan of orphans) {
      db.prepare("DELETE FROM person_contacts WHERE person_id = ?").run(orphan.id);
      db.prepare("DELETE FROM person_skills WHERE person_id = ?").run(orphan.id);
      db.prepare("DELETE FROM person_profiles WHERE person_id = ?").run(orphan.id);
      db.prepare("DELETE FROM verification_results WHERE person_id = ?").run(orphan.id);
      db.prepare("DELETE FROM person_notes WHERE person_id = ?").run(orphan.id);
      db.prepare("DELETE FROM people WHERE id = ?").run(orphan.id);
    }
    db.exec("COMMIT");
    return { removedSources, removedPeople: orphans.length, inspected: rows.length };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

if (import.meta.main) {
  const { openMigratedDb } = await import("../migrate.ts");
  const db = openMigratedDb(process.env.DATABASE_PATH || "scout.db");
  console.log(cleanupNonCandidates(db));
  db.close();
}
