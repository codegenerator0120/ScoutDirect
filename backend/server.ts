import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { loadEnvFile } from "node:process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findLinks, inspectLink, linkLine, pageTarget, periodKey, runScan } from "./scout.ts";

if (existsSync(".env")) loadEnvFile(".env");

type Scan = typeof runScan;
type Result = Awaited<ReturnType<Scan>>;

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

async function readJson(req: IncomingMessage) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 2048) throw Error("Body too large");
    chunks.push(chunk);
  }
  if (!size) return {};
  const body = JSON.parse(Buffer.concat(chunks).toString());
  if (!body || typeof body !== "object" || Array.isArray(body)) throw Error("Expected a JSON object");
  return body as { demo?: unknown; months?: unknown; year?: unknown; month?: unknown; refresh?: unknown };
}

function saveReport(file: string, data: Result) {
  writeFileSync(file + ".tmp", JSON.stringify(data), { mode: 0o600 });
  renameSync(file + ".tmp", file);
}
function present(data: Result) {
  return {
    ...data,
    rows: data.rows.map((row) => (row.links ? row : { ...row, links: linkLine(findLinks(row.body || "")) })),
  };
}
async function analyzeLinks(data: Result) {
  const max = Number(process.env.MAX_PAGES || 40);
  const limit = Number.isInteger(max) && max >= 1 && max <= 200 ? max : 40;
  let calls = 0;
  const rows = [];
  for (const row of data.rows) {
    const found = findLinks(row.body || "");
    const next = { ...row, links: row.links || linkLine(found) };
    const target = pageTarget(found);
    if (target && !next.linkNote && calls < limit) {
      calls++;
      try {
        const inspected = await inspectLink(target.url);
        next.linkNote = inspected.note;
        next.pageEmail = inspected.emails.filter((email) => !(next.email || "").toLowerCase().includes(email)).join(", ");
      } catch (e) {
        next.linkNote = "Page not read · " + (e as Error).message;
      }
    }
    rows.push(next);
  }
  return { ...data, rows, at: new Date().toISOString() };
}
function loadReport(file: string | null) {
  if (!file || !existsSync(file)) return null;
  try {
    const data = JSON.parse(readFileSync(file, "utf8")) as Result;
    if (!data || !Array.isArray(data.rows) || typeof data.at !== "string") return null;
    return data;
  } catch {
    return null;
  }
}
function periodOf(data: Result) {
  if (data.period && /^\d{4}-\d{2}$/.test(data.period)) return data.period;
  const date = data.rows.find((row) => /^\d{4}-\d{2}/.test(row.date || ""))?.date;
  return date ? date.slice(0, 7) : "";
}
function periodFile(reportFile: string, period: string) {
  return path.join(path.dirname(path.resolve(reportFile)), "reports", period + ".json");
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

export function createApp(deps: { scan?: Scan; reportFile?: string | null } = {}) {
  const scan = deps.scan ?? runScan;
  const reportFile = deps.reportFile === undefined ? "report.json" : deps.reportFile;
  const cache = new Map<string, Result>();
  let running = false;
  let analyzing = false;
  let error: string | null = null;
  let latest: Result | null = null;

  function remember(data: Result) {
    const period = data.demo ? "" : periodOf(data);
    const stored = period ? { ...data, period } : data;
    if (period) {
      cache.set(period, stored);
      if (reportFile) {
        const file = periodFile(reportFile, period);
        mkdirSync(path.dirname(file), { recursive: true });
        saveReport(file, stored);
      }
    }
    latest = stored;
    if (reportFile && !data.demo) saveReport(reportFile, stored);
    return stored;
  }
  if (reportFile && existsSync(path.join(path.dirname(path.resolve(reportFile)), "reports"))) {
    for (const name of readdirSync(path.join(path.dirname(path.resolve(reportFile)), "reports"))) {
      if (!/^\d{4}-\d{2}\.json$/.test(name)) continue;
      const saved = loadReport(path.join(path.dirname(path.resolve(reportFile)), "reports", name));
      if (saved) cache.set(name.slice(0, 7), { ...saved, period: name.slice(0, 7) });
    }
  }
  const opened = loadReport(reportFile);
  if (opened) latest = remember(opened);

  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://localhost");
      const urlPath = url.pathname;
      if (req.method === "GET" && urlPath === "/api/status") {
        return send(res, 200, {
          running,
          analyzing,
          error,
          demo: latest?.demo ?? false,
          at: latest?.at ?? null,
          period: latest?.period ?? null,
          candidates: latest ? latest.rows.length : null,
          total: latest?.total ?? null,
          hasReport: latest !== null,
        });
      }
      if (req.method === "GET" && urlPath === "/api/report") {
        const period = url.searchParams.get("period");
        if (period) {
          if (!/^\d{4}-\d{2}$/.test(period)) return send(res, 400, { error: "Invalid period" });
          const found = cache.get(period);
          if (!found) return send(res, 404, { error: "No report for " + period });
          latest = found;
          return send(res, 200, present(found));
        }
        if (!latest) return send(res, 404, { error: "No report yet" });
        return send(res, 200, present(latest));
      }
      if (req.method === "POST" && urlPath === "/api/scan") {
        let body: { demo?: unknown; months?: unknown; year?: unknown; month?: unknown; refresh?: unknown };
        try {
          body = await readJson(req);
        } catch (e) {
          return send(res, 400, { error: (e as Error).message });
        }
        if ("demo" in body && typeof body.demo !== "boolean") return send(res, 400, { error: "Invalid demo" });
        if ("refresh" in body && typeof body.refresh !== "boolean") return send(res, 400, { error: "Invalid refresh" });
        if ("months" in body && body.months !== undefined && (!Number.isInteger(body.months) || (body.months as number) < 1 || (body.months as number) > 24))
          return send(res, 400, { error: "Invalid MONTHS" });
        let year: number | undefined;
        let month: number | undefined;
        if ("year" in body || "month" in body) {
          if (!Number.isInteger(body.year) || !Number.isInteger(body.month)) return send(res, 400, { error: "Invalid year or month" });
          try {
            periodKey(body.year as number, body.month as number);
          } catch (e) {
            return send(res, 400, { error: (e as Error).message });
          }
          year = body.year as number;
          month = body.month as number;
        }
        if (running || analyzing) return send(res, 409, { error: "Scan already running" });
        const demo = body.demo === true;
        const period = !demo && year && month ? periodKey(year, month).key : "";
        if (period && body.refresh !== true && cache.has(period)) {
          latest = cache.get(period)!;
          return send(res, 200, present(latest));
        }
        running = true;
        error = null;
        scan({ demo, out: demo || !reportFile ? null : reportFile, months: body.months as number | undefined, year, month })
          .then((result) => {
            latest = result.demo ? result : remember(result);
            error = null;
          })
          .catch((e: Error) => {
            error = e.message;
            console.error("Scan stopped. No new report.", e.message);
          })
          .finally(() => {
            running = false;
          });
        return send(res, 202, { started: true });
      }
      if (req.method === "POST" && urlPath === "/api/analyze") {
        if (running || analyzing) return send(res, 409, { error: "Scan already running" });
        if (!latest) return send(res, 404, { error: "No report yet" });
        analyzing = true;
        error = null;
        const current = latest;
        analyzeLinks(current)
          .then((result) => {
            latest = result.demo ? result : remember(result);
            error = null;
          })
          .catch((e: Error) => {
            error = e.message;
            console.error("Link analysis stopped.", e.message);
          })
          .finally(() => {
            analyzing = false;
          });
        return send(res, 202, { started: true });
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
