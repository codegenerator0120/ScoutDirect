import type { DatabaseSync } from "node:sqlite";
import { enabledConnectors } from "../connectors/registry.ts";
import type { ConnectorProgress, PlatformId } from "../connectors/types.ts";
import { requestJson } from "../lib/http.ts";
import { upsertRawCandidate } from "./store.ts";

export type FetchState = {
  running: boolean;
  stopping: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  platforms: Record<string, ConnectorProgress>;
  error: string | null;
};

const state: FetchState = {
  running: false,
  stopping: false,
  startedAt: null,
  finishedAt: null,
  platforms: {},
  error: null,
};

let controller: AbortController | null = null;

export function getFetchStatus() {
  return { ...state, platforms: { ...state.platforms } };
}

export function stopFetch() {
  if (!state.running) return getFetchStatus();
  state.stopping = true;
  controller?.abort();
  return getFetchStatus();
}

function progress(platform: PlatformId, patch: Partial<ConnectorProgress>) {
  state.platforms[platform] = {
    platform,
    phase: "idle",
    message: "",
    fetched: 0,
    saved: 0,
    page: 0,
    error: null,
    ...state.platforms[platform],
    ...patch,
  };
}

export async function startFetch(db: DatabaseSync, options: { platforms?: PlatformId[]; months?: number; maxPages?: number } = {}) {
  if (state.running) throw Error("Fetch already running");
  const selected = enabledConnectors(options.platforms);
  if (!selected.length) throw Error("No platforms enabled");

  controller = new AbortController();
  state.running = true;
  state.stopping = false;
  state.startedAt = new Date().toISOString();
  state.finishedAt = null;
  state.error = null;
  state.platforms = {};
  for (const connector of selected) {
    progress(connector.id, { phase: "idle", message: "Queued", fetched: 0, saved: 0, page: 0, error: null });
  }

  const concurrency = Math.max(1, Math.min(8, Number(process.env.FETCH_CONCURRENCY || 3)));
  const queue = [...selected];

  async function runOne() {
    while (queue.length) {
      if (state.stopping || controller?.signal.aborted) return;
      const connector = queue.shift();
      if (!connector) return;
      const started = new Date().toISOString();
      const hist = db.prepare("INSERT INTO fetch_history (platform, started_at, status, message) VALUES (?, ?, 'running', ?)").run(connector.id, started, "started");
      const fetchId = Number(hist.lastInsertRowid);
      progress(connector.id, { phase: "running", message: "Starting", error: null });
      try {
        const rows = await connector.fetchCandidates({
          signal: controller!.signal,
          months: options.months,
          maxPages: options.maxPages,
          getJson: requestJson,
          db,
          onProgress: (update) => progress(connector.id, update),
        });
        let saved = 0;
        let fetched = rows.length;
        if (connector.id === "substack" || connector.id === "jobicy") {
          saved = state.platforms[connector.id]?.saved || 0;
          fetched = state.platforms[connector.id]?.fetched || 0;
        } else {
          for (const row of rows) {
            if (controller?.signal.aborted) break;
            const result = upsertRawCandidate(db, row);
            if (!result.skipped) saved += 1;
          }
        }
        db.prepare("UPDATE fetch_history SET finished_at = ?, status = ?, fetched = ?, saved = ?, message = ? WHERE id = ?").run(
          new Date().toISOString(),
          state.stopping ? "stopped" : "done",
          fetched,
          saved,
          "Fetched " + fetched + ", saved " + saved,
          fetchId,
        );
        progress(connector.id, {
          phase: state.stopping ? "stopped" : "done",
          message: "Fetched " + fetched + ", saved " + saved,
          fetched,
          saved,
          error: null,
        });
      } catch (error) {
        const message = (error as Error).message || String(error);
        db.prepare("UPDATE fetch_history SET finished_at = ?, status = ?, message = ? WHERE id = ?").run(new Date().toISOString(), "error", message, fetchId);
        db.prepare("INSERT INTO fetch_errors (fetch_id, platform, error, at) VALUES (?, ?, ?, ?)").run(fetchId, connector.id, message, new Date().toISOString());
        progress(connector.id, { phase: "error", message, error: message });
      }
    }
  }

  try {
    await Promise.all(Array.from({ length: Math.min(concurrency, selected.length) }, () => runOne()));
  } catch (error) {
    state.error = (error as Error).message;
  } finally {
    state.running = false;
    state.stopping = false;
    state.finishedAt = new Date().toISOString();
    controller = null;
  }
  return getFetchStatus();
}

export function fetchHistory(db: DatabaseSync, limit = 50) {
  return db.prepare("SELECT * FROM fetch_history ORDER BY id DESC LIMIT ?").all(Math.max(1, Math.min(200, limit)));
}
