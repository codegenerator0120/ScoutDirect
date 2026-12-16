import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import type { PlatformId } from "../connectors/types.ts";
import { startFetch, getFetchStatus } from "../discovery/fetch-runner.ts";
import { openMigratedDb } from "../migrate.ts";

if (existsSync(".env")) loadEnvFile(".env");

const platform = process.argv[2] as PlatformId | undefined;
const db = openMigratedDb(process.env.DATABASE_PATH || "scout.db");
await startFetch(db, platform ? { platforms: [platform] } : undefined);
console.log(JSON.stringify(getFetchStatus(), null, 2));
db.close();
