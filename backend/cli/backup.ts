import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { backupDatabase } from "../migrate.ts";

if (existsSync(".env")) loadEnvFile(".env");
const file = process.env.DATABASE_PATH || "scout.db";
const dest = backupDatabase(file);
if (!dest) {
  console.error("No database to backup");
  process.exitCode = 1;
} else console.log(dest);
