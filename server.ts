import { existsSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { loadEnvFile } from "node:process";
import { runScan } from "./scout.ts";

if (existsSync(".env")) loadEnvFile(".env");

type Scan = typeof runScan;
type Result = Awaited<ReturnType<Scan>>;

const page = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><title>Scout | Service</title>
<style>
*{box-sizing:border-box}body{background:#f6f7f3;color:#192e2b;font:15px/1.5 system-ui;margin:0}main{max-width:1150px;margin:auto;padding:32px 5%}header,nav{display:flex;align-items:center;gap:12px;flex-wrap:wrap}header{justify-content:space-between;border-bottom:1px solid #d5ded9;padding-bottom:18px}header b{font-size:21px;letter-spacing:-1px}i{background:#174d42;padding:2px 9px;color:#d5ff94;border-radius:7px;margin-right:7px}h1{font-size:clamp(31px,5vw,46px);letter-spacing:-2px;line-height:1.1;margin:36px 0 10px}p{color:#536860}button{font:inherit;color:white;border:0;background:#174d42;padding:9px 14px;border-radius:8px;cursor:pointer}button.secondary{background:white;color:#192e2b;border:1px solid #cad6d0}button:disabled{opacity:.55;cursor:wait}#status{min-height:1.5em}iframe{width:100%;height:78vh;border:1px solid #dce2dd;border-radius:14px;background:white;margin-top:18px}iframe[hidden]{display:none}@media(max-width:750px){main{padding:18px}}
</style><main>
<header><b><i>↗</i>Scout</b><small>Service</small></header>
<h1>US engineer review</h1>
<p>The service stays running. Start another search whenever you want a new report.</p>
<nav>
<button id="scan" type="button">Run scan</button>
<button id="demo" class="secondary" type="button">Run demo</button>
</nav>
<p id="status" role="status">Checking the latest report…</p>
<iframe id="report" hidden title="Latest scout report"></iframe>
</main>
<script>
const status = document.getElementById("status");
const frame = document.getElementById("report");
const buttons = [...document.querySelectorAll("button")];
let shown = "";
function stamp(at){ return new Date(at).toLocaleString(); }
function paint(s){
  buttons.forEach(b => b.disabled = s.running);
  if (s.running) status.textContent = "Scanning Hacker News. This stays running until the search finishes.";
  else if (s.error) status.textContent = "Scan stopped. No new report. " + s.error;
  else if (s.at) status.textContent = s.candidates + " potential US engineers from " + s.total + " posts. Updated " + stamp(s.at) + (s.demo ? ". Fictional demo." : ".");
  else if (s.hasReport) status.textContent = "A saved report is ready.";
  else status.textContent = "No report yet. Run a scan to search Hacker News.";
  if (s.hasReport && !s.running && shown !== s.at){
    shown = s.at;
    frame.hidden = false;
    frame.src = "/report?at=" + encodeURIComponent(s.at);
  }
}
async function refresh(){
  const s = await (await fetch("/status")).json();
  paint(s);
  if (s.running) setTimeout(refresh, 1000);
}
async function start(demo){
  buttons.forEach(b => b.disabled = true);
  status.textContent = demo ? "Starting the fictional demo…" : "Starting a Hacker News scan…";
  const res = await fetch("/scan", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ demo }) });
  const body = await res.json();
  if (!res.ok) {
    status.textContent = body.error || "Scan did not start.";
    buttons.forEach((b) => (b.disabled = false));
    return;
  }
  refresh();
}
document.getElementById("scan").onclick = () => start(false);
document.getElementById("demo").onclick = () => start(true);
refresh();
</script></html>`;

function send(res: ServerResponse, status: number, body: unknown, type = "application/json; charset=utf-8") {
  const payload = typeof body === "string" ? body : JSON.stringify(body);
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
  return body as { demo?: unknown; months?: unknown };
}

export function createApp(deps: { scan?: Scan } = {}) {
  const scan = deps.scan ?? runScan;
  let running = false;
  let error: string | null = null;
  let latest: Result | null = null;

  function reportHtml() {
    if (latest) return latest.html;
    if (existsSync("report.html")) return readFileSync("report.html", "utf8");
    return null;
  }

  return createServer(async (req, res) => {
    try {
      const path = new URL(req.url || "/", "http://localhost").pathname;
      if (req.method === "GET" && (path === "/" || path === "/index.html")) return send(res, 200, page, "text/html; charset=utf-8");
      if (req.method === "GET" && path === "/status") {
        const html = reportHtml();
        return send(res, 200, {
          running,
          error,
          demo: latest?.demo ?? false,
          at: latest?.at ?? null,
          candidates: latest ? latest.rows.length : null,
          total: latest?.total ?? null,
          hasReport: html !== null,
        });
      }
      if (req.method === "GET" && path === "/report") {
        const html = reportHtml();
        if (!html) return send(res, 404, { error: "No report yet" });
        return send(res, 200, html, "text/html; charset=utf-8");
      }
      if (req.method === "POST" && path === "/scan") {
        let body: { demo?: unknown; months?: unknown };
        try {
          body = await readJson(req);
        } catch (e) {
          return send(res, 400, { error: (e as Error).message });
        }
        if ("demo" in body && typeof body.demo !== "boolean") return send(res, 400, { error: "Invalid demo" });
        if ("months" in body && body.months !== undefined && (!Number.isInteger(body.months) || (body.months as number) < 1 || (body.months as number) > 24))
          return send(res, 400, { error: "Invalid MONTHS" });
        if (running) return send(res, 409, { error: "Scan already running" });
        const demo = body.demo === true;
        running = true;
        error = null;
        scan({ demo, out: demo ? null : "report.html", months: body.months as number | undefined })
          .then((result) => {
            latest = result;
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
