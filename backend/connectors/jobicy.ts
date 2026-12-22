import type { DatabaseSync } from "node:sqlite";
import { fetchJobicyProfiles } from "../jobicy/import.ts";
import type { Connector, ConnectorContext, RawCandidate } from "./types.ts";

export const jobicyConnector: Connector = {
  id: "jobicy",
  label: "Jobicy",
  enabledEnv: "ENABLE_JOBICY",
  async fetchCandidates(ctx: ConnectorContext) {
    ctx.onProgress?.({ platform: "jobicy", phase: "running", message: "Reading public Jobicy talent pages", fetched: 0, saved: 0, page: 1, error: null });
    const db = (ctx as ConnectorContext & { db?: DatabaseSync }).db;
    if (!db) {
      ctx.onProgress?.({ platform: "jobicy", phase: "done", message: "No database handle for Jobicy import", fetched: 0, saved: 0, page: 1, error: null });
      return [];
    }
    const result = await fetchJobicyProfiles(db, {
      signal: ctx.signal,
      maxPages: ctx.maxPages,
      onProgress: (update) => ctx.onProgress?.({ platform: "jobicy", phase: "running", ...update, error: null }),
    });
    ctx.onProgress?.({
      platform: "jobicy",
      phase: "done",
      message: "Found " + result.found + " profiles, added " + result.imported,
      fetched: result.found,
      saved: result.imported,
      page: result.pages,
      error: null,
    });
    return [] as RawCandidate[];
  },
};
