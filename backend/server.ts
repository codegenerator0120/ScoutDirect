import { existsSync, readFileSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import { loadEnvFile } from "node:process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { latestPeriod, listPeriods, openDb, readMonth, type StoredMonth } from "./db.ts";
import { findLinks, linkLine } from "./scout.ts";

if (existsSync(".env")) loadEnvFile(".env");

const frontendRoot = path.resolve(fileURLToPath(new URL("../frontend/", import.meta.url)));
const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
};

function send(res: ServerResponse, status: number, body: unknown, type = "application/json; charset=utf-8") {
  const payload = typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
  res.end(payload);
}

function present(data: StoredMonth) {
  return {
    ...data,
    rows: data.rows.map((row) => (row.links ? row : { ...row, links: linkLine(findLinks(row.body || "")) })),
  };
}

function staticFile(urlPath: string) {
  let rel = "index.html";
  if (urlPath !== "/") {
    try {
      rel = decodeURIComponent(urlPath.slice(1));
    } catch {
      return null;
    }
  }
  if (!rel || rel.includes("\0")) return null;
  const file = path.resolve(frontendRoot, rel);
  if (file !== frontendRoot && !file.startsWith(frontendRoot + path.sep)) return null;
  const type = types[path.extname(file)];
  if (!type || !existsSync(file)) return null;
  return { body: readFileSync(file), type };
}

export function createApp(deps: { dbFile?: string | null } = {}) {
  const db = openDb(deps.dbFile === undefined ? "scout.db" : deps.dbFile || ":memory:");
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://localhost");
      const urlPath = url.pathname;
      if (req.method === "GET" && urlPath === "/api/status") {
        const period = latestPeriod(db);
        const latest = period ? readMonth(db, period) : null;
        return send(res, 200, {
          running: false,
          analyzing: false,
          error: null,
          demo: false,
          at: latest?.at ?? null,
          period: period || null,
          periods: listPeriods(db),
          candidates: latest ? latest.rows.length : null,
          total: latest?.total ?? null,
          hasReport: latest !== null,
        });
      }
      if (req.method === "GET" && urlPath === "/api/report") {
        const requested = url.searchParams.get("period") || latestPeriod(db);
        if (requested && !/^\d{4}-\d{2}$/.test(requested)) return send(res, 400, { error: "Invalid period" });
        const found = requested ? readMonth(db, requested) : null;
        if (!found) return send(res, 404, { error: "No saved month" });
        return send(res, 200, present(found));
      }
      if (req.method === "GET") {
        const file = staticFile(urlPath);
        if (file) return send(res, 200, file.body, file.type);
      }
      send(res, 404, { error: "Not found" });
    } catch (e) {
      send(res, 500, { error: (e as Error).message });
    }
  });
}

if (import.meta.main) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || "127.0.0.1";
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("Invalid PORT");
  const server = createApp();
  server.listen(port, host, () => console.log("Scout listening on http://" + host + ":" + port));
  const stop = () => server.close(() => process.exit(0));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}
