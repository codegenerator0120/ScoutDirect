import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { clearEdits, mergeMonth, openDb, resetStatus } from "./db.ts";
import { periodKey, runScan } from "./scout.ts";

if (existsSync(".env")) loadEnvFile(".env");

const reset = process.argv.includes("--reset");
const args = process.argv.slice(2).filter((arg) => arg !== "--reset");
const year = Number(args[0] || 2026);
const only = args[1] ? Number(args[1]) : 0;
const months = only ? [only] : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const db = openDb("scout.db");
const failed: string[] = [];

for (const month of months) {
  const period = periodKey(year, month);
  try {
    if (reset) {
      clearEdits(db, period.key);
      resetStatus(db, period.key);
      console.log("reset", period.key);
    }
    console.log("fetching", period.label);
    const data = await runScan({ year, month, out: null });
    const result = mergeMonth(db, data);
    console.log(period.key, result.added, "new,", result.updated, "updated,", result.kept, "unchanged");
  } catch (error) {
    failed.push(period.key);
    console.error("failed", period.key, (error as Error).message);
  }
}

db.close();
if (failed.length) {
  console.error("Not fetched:", failed.join(", "));
  process.exitCode = 1;
}
