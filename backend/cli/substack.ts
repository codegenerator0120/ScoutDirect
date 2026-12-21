import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { importSubstackSource, reimportStoredPublications } from "../substack/import.ts";
import { openMigratedDb } from "../migrate.ts";

if (existsSync(".env")) loadEnvFile(".env");

const db = openMigratedDb(process.env.DATABASE_PATH || "scout.db");
const url = process.argv[2];
const result = url ? await importSubstackSource(db, url) : await reimportStoredPublications(db);
console.log(JSON.stringify(result, null, 2));
db.close();
