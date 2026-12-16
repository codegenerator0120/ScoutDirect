import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { listPeople } from "../discovery/store.ts";
import { verifyPerson } from "../discovery/verify.ts";
import { openMigratedDb } from "../migrate.ts";

if (existsSync(".env")) loadEnvFile(".env");

const db = openMigratedDb(process.env.DATABASE_PATH || "scout.db");
const id = Number(process.argv[2] || 0);
if (id) {
  console.log(JSON.stringify(await verifyPerson(db, id), null, 2));
} else {
  const { rows } = listPeople(db, { pageSize: 25, github: "1" });
  for (const row of rows as any[]) {
    try {
      const result = await verifyPerson(db, row.id);
      console.log(row.id, (result?.person as any)?.verification_status);
    } catch (error) {
      console.error(row.id, (error as Error).message);
    }
  }
}
db.close();
