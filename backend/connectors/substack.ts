import type { DatabaseSync } from "node:sqlite";
import { importConfiguredFeeds } from "../substack/import.ts";
import type { Connector, ConnectorContext, RawCandidate } from "./types.ts";

export const substackConnector: Connector = {
  id: "substack",
  label: "Substack",
  enabledEnv: "ENABLE_SUBSTACK",
  async fetchCandidates(ctx: ConnectorContext) {
    ctx.onProgress?.({ platform: "substack", phase: "running", message: "Refreshing configured RSS feeds", fetched: 0, saved: 0, page: 1, error: null });
    const db = (ctx as ConnectorContext & { db?: DatabaseSync }).db;
    if (!db) {
      ctx.onProgress?.({ platform: "substack", phase: "done", message: "No database handle for Substack import", fetched: 0, saved: 0, page: 1, error: null });
      return [];
    }
    const results = await importConfiguredFeeds(db, { signal: ctx.signal });
    const saved = results.filter((row) => !row.skipped).length;
    ctx.onProgress?.({
      platform: "substack",
      phase: "done",
      message: "Imported " + saved + " of " + results.length + " feeds",
      fetched: results.length,
      saved,
      page: 1,
      error: null,
    });
    return [] as RawCandidate[];
  },
};
