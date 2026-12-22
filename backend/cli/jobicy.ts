import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { fetchJobicyProfiles, importJobicySource } from "../jobicy/import.ts";
import { openMigratedDb } from "../migrate.ts";

if (existsSync(".env")) loadEnvFile(".env");

const db = openMigratedDb(process.env.DATABASE_PATH || "scout.db");
const url = process.argv[2];
const result = url ? await importJobicySource(db, url) : await fetchJobicyProfiles(db);
console.log(JSON.stringify(result, null, 2));
db.close();
