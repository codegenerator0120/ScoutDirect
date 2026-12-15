import { existsSync, readFileSync, readdirSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { hasMonth, openDb, saveMonth } from "./db.ts";
import { periodKey, runScan } from "./scout.ts";

if (existsSync(".env")) loadEnvFile(".env");

const db = openDb("scout.db");
if (existsSync("reports")) {
  for (const name of readdirSync("reports")) {
    if (!/^2026-\d{2}\.json$/.test(name)) continue;
    const period = name.slice(0, 7);
    if (hasMonth(db, period)) continue;
    const saved = JSON.parse(readFileSync("reports/" + name, "utf8"));
    saveMonth(db, { ...saved, period });
    console.log("imported", period, saved.rows.length);
  }
}

const failed: string[] = [];
for (let month = 1; month <= 12; month++) {
  const period = periodKey(2026, month);
  if (hasMonth(db, period.key)) {
    console.log("kept", period.key);
    continue;
  }
  try {
    console.log("fetching", period.label);
    const data = await runScan({ year: 2026, month, out: "reports/" + period.key + ".json" });
    saveMonth(db, data);
    console.log("saved", period.key, data.rows.length);
  } catch (error) {
    failed.push(period.key);
    console.error("failed", period.key, (error as Error).message);
  }
}

db.close();
if (failed.length) {
  console.error("Missing months:", failed.join(", "));
  process.exitCode = 1;
} else console.log("All 2026 months are in scout.db");
