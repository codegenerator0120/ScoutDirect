import { existsSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { loadEnvFile } from "node:process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { listPlatforms } from "./connectors/registry.ts";
import type { PlatformId } from "./connectors/types.ts";
import { latestPeriod, listPeriods, readMonth, readReviewMonth, updateCandidate, type StoredMonth, type StoredRow } from "./db.ts";
import { addPersonNote, exportPeople, getPerson, listPeople, statistics, updatePersonStatus, type PeopleQuery } from "./discovery/store.ts";
import { fetchHistory, getFetchStatus, startFetch, stopFetch } from "./discovery/fetch-runner.ts";
import { verifyPerson } from "./discovery/verify.ts";
import { openMigratedDb } from "./migrate.ts";
import { findLinks, linkLine } from "./scout.ts";
import { importConfiguredFeeds, importSubstackSource, reimportStoredPublications } from "./substack/import.ts";
import { fetchSubstackSearch } from "./substack/search.ts";
import { exportSubstack, getSubstackProfile, listFeeds, listSubstackProfiles, removeFeed, updateSubstackProfile, type SubstackQuery } from "./substack/store.ts";
import { verifySubstackProfile } from "./substack/verify.ts";
import { fetchJobicyProfiles, importJobicySource } from "./jobicy/import.ts";
import { exportFormation, getFormationProfile, listFormationProfiles, updateFormationProfile, type FormationQuery } from "./formation/store.ts";
import { addManualProfile, deleteManualProfile, exportManual, getManualProfile, listManualProfiles, updateManualProfile, type ManualQuery } from "./manual/store.ts";
import { exportJobicy, getJobicyProfile, listJobicyProfiles, updateJobicyProfile, type JobicyQuery } from "./jobicy/store.ts";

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

async function readJson(req: IncomingMessage) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 200000) throw Error("Body too large");
    chunks.push(chunk);
  }
  if (!size) return {};
  const body = JSON.parse(Buffer.concat(chunks).toString());
  if (!body || typeof body !== "object" || Array.isArray(body)) throw Error("Expected a JSON object");
  return body as Record<string, unknown>;
}

function present(data: StoredMonth) {
  return {
    ...data,
    rows: data.rows.map((row) => (row.links ? row : { ...row, links: linkLine(findLinks(row.body || "")) })),
  };
}

const monthNames = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

function periodFromParts(year: string, monthToken: string) {
  if (!/^\d{4}$/.test(year)) return null;
  const named = monthNames.indexOf(monthToken.toLowerCase());
  let month = named >= 0 ? named + 1 : 0;
  if (!month && /^\d{1,2}$/.test(monthToken)) month = Number(monthToken);
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  return year + "-" + String(month).padStart(2, "0");
}

function parsePeriodPath(pathname: string) {
  const match = pathname.match(/^\/(?:(api)\/)?(?:(hn|hackernews)\/)?(\d{4})\/([A-Za-z]+|\d{1,2})(?:\/(candidate))?\/?$/);
  if (!match) return null;
  const period = periodFromParts(match[3], match[4]);
  if (!period) return null;
  return { api: Boolean(match[1]), site: match[2] ? "hn" : "", period, candidate: match[5] === "candidate" };
}

function periodPagePath(period: string) {
  if (!/^\d{4}-\d{2}$/.test(period)) return "/hn/";
  const month = monthNames[Number(period.slice(5, 7)) - 1];
  return month ? "/hn/" + period.slice(0, 4) + "/" + month + "/" : "/hn/";
}

const pageSites = new Set(["discovery", "substack", "jobicy", "formation", "manual", "elixir", "golang", "bubble", "remote", "devto", "github", "gitlab", "fetch", "stats"]);

function parseSitePagePath(pathname: string) {
  const match = pathname.match(/^\/([A-Za-z]+)\/?$/);
  if (!match) return null;
  const slug = match[1].toLowerCase();
  if (slug === "hn" || slug === "hackernews") return { slug: "hn", tab: "review" };
  if (!pageSites.has(slug)) return null;
  if (slug === "fetch" || slug === "stats" || slug === "discovery" || slug === "substack" || slug === "jobicy" || slug === "formation" || slug === "manual") return { slug, tab: slug };
  return { slug, tab: "discovery", platform: slug === "remote" ? "remote" : slug };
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

function jobicyQueryFrom(url: URL): JobicyQuery {
  const q: JobicyQuery = {};
  for (const key of ["q", "location", "status", "tech", "linkedin", "github", "sort"] as const) {
    const value = url.searchParams.get(key);
    if (value) q[key] = value;
  }
  if (url.searchParams.get("page")) q.page = Number(url.searchParams.get("page"));
  if (url.searchParams.get("pageSize")) q.pageSize = Number(url.searchParams.get("pageSize"));
  return q;
}

function formationQueryFrom(url: URL): FormationQuery {
  const q: FormationQuery = {};
  for (const key of ["q", "location", "status", "role", "sort"] as const) {
    const value = url.searchParams.get(key);
    if (value) q[key] = value;
  }
  if (url.searchParams.get("page")) q.page = Number(url.searchParams.get("page"));
  if (url.searchParams.get("pageSize")) q.pageSize = Number(url.searchParams.get("pageSize"));
  return q;
}

function substackQueryFrom(url: URL): SubstackQuery {
  const q: SubstackQuery = {};
  for (const key of ["q", "location", "state", "role", "activity", "verification", "status", "tech", "availability", "linkedin", "github", "website", "duplicate", "sort"] as const) {
    const value = url.searchParams.get(key);
    if (value) q[key] = value;
  }
  if (url.searchParams.get("page")) q.page = Number(url.searchParams.get("page"));
  if (url.searchParams.get("pageSize")) q.pageSize = Number(url.searchParams.get("pageSize"));
  return q;
}

const siteAliases: Record<string, PlatformId> = {
  hn: "hackernews",
  hackernews: "hackernews",
  elixir: "elixir",
  golang: "golang",
  bubble: "bubble",
  remote: "remote",
  remotedevelopers: "remote",
  devto: "devto",
  github: "github",
  gitlab: "gitlab",
  substack: "substack",
  jobicy: "jobicy",
};

function siteCatalog() {
  return listPlatforms().map((platform) => {
    const slug = platform.id === "hackernews" ? "hn" : platform.id;
    return {
      ...platform,
      slug,
      api: "/api/" + slug,
      page: slug === "hn" ? "/hn/" : "/" + slug + "/",
      fetch: "/api/" + slug + "/fetch",
      exportCsv: "/api/" + slug + "/export/csv",
      exportJson: "/api/" + slug + "/export/json",
    };
  });
}

function parseSitePath(pathname: string) {
  const match = pathname.match(/^\/api\/([A-Za-z]+)(?:\/(fetch|export|history|status|feeds|profiles|import)(?:\/(csv|json|xlsx|\d+)(?:\/(verify))?)?)?\/?$/);
  if (!match) return null;
  const site = siteAliases[match[1].toLowerCase()];
  if (!site) return null;
  return { site, slug: match[1].toLowerCase(), action: match[2] || "", extra: match[3] || "", verify: match[4] === "verify" };
}

function peopleQueryFrom(url: URL): PeopleQuery {
  const q: PeopleQuery = {};
  for (const key of [
    "platform",
    "country",
    "state",
    "city",
    "tech",
    "title",
    "experience",
    "availability",
    "freelance",
    "contract",
    "email",
    "github",
    "gitlab",
    "linkedin",
    "portfolio",
    "verification",
    "contact",
    "q",
    "year",
    "month",
  ] as const) {
    const value = url.searchParams.get(key);
    if (value) q[key] = value;
  }
  if (url.searchParams.get("page")) q.page = Number(url.searchParams.get("page"));
  if (url.searchParams.get("pageSize")) q.pageSize = Number(url.searchParams.get("pageSize"));
  return q;
}

export function createApp(deps: { dbFile?: string | null } = {}) {
  const dbFile = deps.dbFile === undefined ? process.env.DATABASE_PATH || "scout.db" : deps.dbFile || ":memory:";
  const db = openMigratedDb(dbFile);

  if (String(process.env.AUTO_FETCH || "").toLowerCase() === "true") {
    const hours = Math.max(1, Number(process.env.AUTO_FETCH_INTERVAL_HOURS || 24));
    setInterval(() => {
      if (!getFetchStatus().running) startFetch(db).catch(() => {});
    }, hours * 3600 * 1000);
  }

  const substackHours = Number(process.env.SUBSTACK_AUTO_REFRESH_HOURS || 0);
  if (substackHours > 0) {
    setInterval(() => {
      importConfiguredFeeds(db).catch(() => {});
    }, Math.max(1, substackHours) * 3600 * 1000);
  }

  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://localhost");
      const urlPath = url.pathname;

      if (req.method === "GET" && urlPath === "/api/status") {
        const period = latestPeriod(db);
        const latest = period ? readMonth(db, period) : null;
        const fetch = getFetchStatus();
        return send(res, 200, {
          running: fetch.running,
          analyzing: fetch.running,
          error: fetch.error,
          demo: false,
          at: latest?.at ?? null,
          period: period || null,
          periods: listPeriods(db),
          candidates: latest ? latest.rows.length : null,
          total: latest?.total ?? null,
          hasReport: latest !== null,
          fetch,
        });
      }

      if (req.method === "GET" && urlPath === "/api/report") {
        const requested = url.searchParams.get("period") || latestPeriod(db);
        if (requested && !/^\d{4}-\d{2}$/.test(requested)) return send(res, 400, { error: "Invalid period" });
        const found = requested ? readReviewMonth(db, requested) : null;
        if (!found) return send(res, 404, { error: "No saved month" });
        return send(res, 200, present(found));
      }

      const periodRoute = parsePeriodPath(urlPath);
      if (periodRoute?.api && req.method === "GET" && !periodRoute.candidate) {
        const found = readReviewMonth(db, periodRoute.period);
        if (!found) return send(res, 404, { error: "No saved month" });
        return send(res, 200, present(found));
      }

      if (req.method === "PATCH" && (urlPath === "/api/candidate" || (periodRoute?.api && periodRoute.candidate))) {
        let body: Record<string, unknown>;
        try {
          body = await readJson(req);
        } catch (e) {
          return send(res, 400, { error: (e as Error).message });
        }
        const period = periodRoute?.period || (typeof body.period === "string" ? body.period : "");
        if (!/^\d{4}-\d{2}$/.test(period) || !Number.isInteger(body.position)) return send(res, 400, { error: "Invalid candidate" });
        const patch: Partial<StoredRow> = {};
        for (const key of ["status", "author", "location", "date", "email", "profileEmail", "github", "gh", "repos", "linkedin", "li", "links", "linkNote", "pageEmail", "match", "source", "body"] as const) {
          if (key in body) patch[key] = body[key] as string;
        }
        try {
          const saved = updateCandidate(db, period, body.position as number, patch);
          return send(res, 200, { ok: true, ...saved });
        } catch (e) {
          const message = (e as Error).message;
          return send(res, message === "Candidate not found" ? 404 : 400, { error: message });
        }
      }

      if (req.method === "GET" && urlPath === "/api/platforms") return send(res, 200, { platforms: listPlatforms() });
      if (req.method === "GET" && urlPath === "/api/sites") return send(res, 200, { sites: siteCatalog() });

      const hnMonth = urlPath.match(/^\/api\/hn\/(\d{4})\/([A-Za-z]+|\d{1,2})(?:\/(candidate))?\/?$/);
      if (hnMonth) {
        const period = periodFromParts(hnMonth[1], hnMonth[2]);
        if (!period) return send(res, 400, { error: "Invalid period" });
        if (req.method === "GET" && !hnMonth[3]) {
          const found = readReviewMonth(db, period);
          if (!found) return send(res, 404, { error: "No saved month" });
          return send(res, 200, present(found));
        }
        if (req.method === "PATCH" && hnMonth[3] === "candidate") {
          let body: Record<string, unknown>;
          try {
            body = await readJson(req);
          } catch (e) {
            return send(res, 400, { error: (e as Error).message });
          }
          if (!Number.isInteger(body.position)) return send(res, 400, { error: "Invalid candidate" });
          const patch: Partial<StoredRow> = {};
          for (const key of ["status", "author", "location", "date", "email", "profileEmail", "github", "gh", "repos", "linkedin", "li", "links", "linkNote", "pageEmail", "match", "source", "body"] as const) {
            if (key in body) patch[key] = body[key] as string;
          }
          try {
            const saved = updateCandidate(db, period, body.position as number, patch);
            return send(res, 200, { ok: true, ...saved });
          } catch (e) {
            const message = (e as Error).message;
            return send(res, message === "Candidate not found" ? 404 : 400, { error: message });
          }
        }
      }

      if (urlPath === "/api/formation" || urlPath.startsWith("/api/formation/")) {
        const rest = urlPath.slice("/api/formation".length).replace(/^\/|\/$/g, "");
        if (req.method === "GET" && (rest === "" || rest === "profiles")) {
          return send(res, 200, { site: "formation", ...listFormationProfiles(db, formationQueryFrom(url)) });
        }
        if (req.method === "GET" && rest === "export/csv") return send(res, 200, exportFormation(db, formationQueryFrom(url), "csv"), "text/csv; charset=utf-8");
        if (req.method === "GET" && rest === "export/json") return send(res, 200, exportFormation(db, formationQueryFrom(url), "json"), "application/json; charset=utf-8");
        const profile = rest.match(/^profiles\/(\d+)$/);
        if (profile && req.method === "GET") {
          const found = getFormationProfile(db, Number(profile[1]));
          return found ? send(res, 200, found) : send(res, 404, { error: "Not found" });
        }
        if (profile && req.method === "PATCH") {
          try {
            return send(res, 200, { ok: true, ...updateFormationProfile(db, Number(profile[1]), await readJson(req)) });
          } catch (e) {
            const message = (e as Error).message;
            return send(res, message === "Profile not found" ? 404 : 400, { error: message });
          }
        }
      }

      if (urlPath === "/api/manual" || urlPath.startsWith("/api/manual/")) {
        const rest = urlPath.slice("/api/manual".length).replace(/^\/|\/$/g, "");
        const query = Object.fromEntries(url.searchParams) as ManualQuery;
        if (req.method === "GET" && (rest === "" || rest === "profiles")) return send(res, 200, { site: "manual", ...listManualProfiles(db, query) });
        if (req.method === "GET" && rest === "export/csv") return send(res, 200, exportManual(db, query, "csv"), "text/csv; charset=utf-8");
        if (req.method === "GET" && rest === "export/json") return send(res, 200, exportManual(db, query, "json"), "application/json; charset=utf-8");
        const profile = rest.match(/^profiles\/(\d+)$/);
        try {
          if (req.method === "POST" && rest === "profiles") return send(res, 201, addManualProfile(db, await readJson(req)));
          if (profile && req.method === "GET") {
            const found = getManualProfile(db, Number(profile[1]));
            return found ? send(res, 200, found) : send(res, 404, { error: "Not found" });
          }
          if (profile && req.method === "PATCH") return send(res, 200, { ok: true, ...updateManualProfile(db, Number(profile[1]), await readJson(req)) });
          if (profile && req.method === "DELETE") return send(res, 200, { ok: true, ...deleteManualProfile(db, Number(profile[1])) });
        } catch (e) {
          const message = (e as Error).message;
          return send(res, message === "Profile not found" ? 404 : message.startsWith("Already added") ? 409 : 400, { error: message });
        }
      }

      const siteRoute = parseSitePath(urlPath);
      if (siteRoute) {
        const { site, action, extra } = siteRoute;
        if (req.method === "GET" && !action) {
          if (site === "substack") {
            return send(res, 200, { site, ...listSubstackProfiles(db, substackQueryFrom(url)), feeds: listFeeds(db) });
          }
          if (site === "jobicy") {
            return send(res, 200, { site, ...listJobicyProfiles(db, jobicyQueryFrom(url)) });
          }
          const query = peopleQueryFrom(url);
          query.platform = site;
          const people = listPeople(db, query);
          if (site === "hackernews") {
            return send(res, 200, { site, periods: listPeriods(db), latest: latestPeriod(db) || null, ...people });
          }
          return send(res, 200, { site, ...people });
        }
        if (req.method === "GET" && action === "history") {
          const history = fetchHistory(db, Number(url.searchParams.get("limit") || 50)).filter((row: any) => row.platform === site);
          return send(res, 200, { site, history });
        }
        if (req.method === "GET" && action === "status") {
          const status = getFetchStatus();
          return send(res, 200, { site, running: status.running, platform: status.platforms[site] || null, error: status.error });
        }
        if (req.method === "POST" && action === "fetch") {
          try {
            if (site === "jobicy") {
              const body = await readJson(req);
              if (typeof body.url === "string" && body.url.trim()) return send(res, 200, await importJobicySource(db, body.url));
              return send(res, 200, await fetchJobicyProfiles(db));
            }
            startFetch(db, { platforms: [site] }).catch(() => {});
            return send(res, 202, { site, ...getFetchStatus() });
          } catch (e) {
            return send(res, 409, { error: (e as Error).message });
          }
        }
        if (req.method === "GET" && action === "export" && (extra === "csv" || extra === "json" || extra === "xlsx")) {
          if (site === "substack") {
            if (extra === "xlsx") return send(res, 200, exportSubstack(db, substackQueryFrom(url), "xlsx"), "application/vnd.ms-excel");
            return send(res, 200, exportSubstack(db, substackQueryFrom(url), extra), extra === "csv" ? "text/csv; charset=utf-8" : "application/json; charset=utf-8");
          }
          if (site === "jobicy") {
            if (extra === "xlsx") return send(res, 400, { error: "Excel export is available for Substack" });
            return send(res, 200, exportJobicy(db, jobicyQueryFrom(url), extra), extra === "csv" ? "text/csv; charset=utf-8" : "application/json; charset=utf-8");
          }
          if (extra === "xlsx") return send(res, 400, { error: "Excel export is available for Substack" });
          const query = peopleQueryFrom(url);
          query.platform = site;
          return send(res, 200, exportPeople(db, query, extra), extra === "csv" ? "text/csv; charset=utf-8" : "application/json; charset=utf-8");
        }
        if (site === "substack" && action === "feeds" && req.method === "GET" && !extra) return send(res, 200, { feeds: listFeeds(db) });
        if (site === "substack" && action === "profiles" && req.method === "GET" && !extra) return send(res, 200, listSubstackProfiles(db, substackQueryFrom(url)));
        if (site === "substack" && action === "profiles" && extra && req.method === "GET" && !siteRoute.verify) {
          const found = getSubstackProfile(db, Number(extra));
          if (!found) return send(res, 404, { error: "Not found" });
          return send(res, 200, found);
        }
        if (site === "jobicy" && action === "profiles" && req.method === "GET" && !extra) return send(res, 200, listJobicyProfiles(db, jobicyQueryFrom(url)));
        if (site === "jobicy" && action === "profiles" && extra && req.method === "GET") {
          const found = getJobicyProfile(db, Number(extra));
          if (!found) return send(res, 404, { error: "Not found" });
          return send(res, 200, found);
        }
      }
      if (req.method === "GET" && urlPath === "/api/statistics") return send(res, 200, statistics(db));
      if (req.method === "GET" && urlPath === "/api/fetch/status") return send(res, 200, getFetchStatus());
      if (req.method === "GET" && urlPath === "/api/fetch/history") return send(res, 200, { history: fetchHistory(db, Number(url.searchParams.get("limit") || 50)) });

      if (req.method === "POST" && urlPath === "/api/fetch/start") {
        let body: Record<string, unknown> = {};
        try {
          body = await readJson(req);
        } catch (e) {
          return send(res, 400, { error: (e as Error).message });
        }
        const platforms = Array.isArray(body.platforms) ? (body.platforms as PlatformId[]) : undefined;
        try {
          // fire and continue; client polls status
          startFetch(db, { platforms, months: body.months ? Number(body.months) : undefined, maxPages: body.maxPages ? Number(body.maxPages) : undefined }).catch(() => {});
          return send(res, 202, getFetchStatus());
        } catch (e) {
          return send(res, 409, { error: (e as Error).message });
        }
      }

      if (req.method === "POST" && urlPath === "/api/fetch/stop") return send(res, 200, stopFetch());

      if (req.method === "GET" && urlPath === "/api/candidates") return send(res, 200, listPeople(db, peopleQueryFrom(url)));

      if (req.method === "GET" && urlPath === "/api/export/json") {
        return send(res, 200, exportPeople(db, peopleQueryFrom(url), "json"), "application/json; charset=utf-8");
      }
      if (req.method === "GET" && urlPath === "/api/export/csv") {
        return send(res, 200, exportPeople(db, peopleQueryFrom(url), "csv"), "text/csv; charset=utf-8");
      }

      const candidateMatch = urlPath.match(/^\/api\/candidates\/(\d+)(?:\/(sources|verification|status|notes|verify))?$/);
      if (candidateMatch) {
        const id = Number(candidateMatch[1]);
        const action = candidateMatch[2] || "";
        if (req.method === "GET" && !action) {
          const found = getPerson(db, id);
          if (!found) return send(res, 404, { error: "Not found" });
          return send(res, 200, found);
        }
        if (req.method === "GET" && action === "sources") {
          const found = getPerson(db, id);
          if (!found) return send(res, 404, { error: "Not found" });
          return send(res, 200, { sources: found.sources });
        }
        if (req.method === "GET" && action === "verification") {
          const found = getPerson(db, id);
          if (!found) return send(res, 404, { error: "Not found" });
          return send(res, 200, { verification: found.verification, status: (found.person as any).verification_status });
        }
        if (req.method === "POST" && action === "verify") {
          try {
            return send(res, 200, await verifyPerson(db, id));
          } catch (e) {
            return send(res, 400, { error: (e as Error).message });
          }
        }
        if (req.method === "PATCH" && action === "status") {
          try {
            const body = await readJson(req);
            return send(
              res,
              200,
              updatePersonStatus(db, id, {
                contact_status: body.contact_status as string | undefined,
                verification_status: body.verification_status as string | undefined,
                do_not_contact: body.do_not_contact as number | undefined,
                review_notes: body.review_notes as string | undefined,
              }),
            );
          } catch (e) {
            const message = (e as Error).message;
            return send(res, message === "Candidate not found" ? 404 : 400, { error: message });
          }
        }
        if ((req.method === "PATCH" || req.method === "POST") && action === "notes") {
          try {
            const body = await readJson(req);
            if (typeof body.note === "string") return send(res, 200, addPersonNote(db, id, body.note));
            if (typeof body.review_notes === "string") return send(res, 200, updatePersonStatus(db, id, { review_notes: body.review_notes }));
            throw Error("Note required");
          } catch (e) {
            const message = (e as Error).message;
            return send(res, message === "Candidate not found" ? 404 : 400, { error: message });
          }
        }
      }

      if (req.method === "GET" && urlPath === "/api/jobicy/profiles") return send(res, 200, listJobicyProfiles(db, jobicyQueryFrom(url)));
      if (req.method === "POST" && (urlPath === "/api/jobicy/fetch" || urlPath === "/api/jobicy/import")) {
        try {
          const body = await readJson(req);
          if (typeof body.url === "string" && body.url.trim()) return send(res, 200, await importJobicySource(db, body.url));
          return send(res, 200, await fetchJobicyProfiles(db));
        } catch (e) {
          return send(res, 400, { error: (e as Error).message });
        }
      }
      if (req.method === "GET" && urlPath === "/api/jobicy/export/json") {
        return send(res, 200, exportJobicy(db, jobicyQueryFrom(url), "json"), "application/json; charset=utf-8");
      }
      if (req.method === "GET" && urlPath === "/api/jobicy/export/csv") {
        return send(res, 200, exportJobicy(db, jobicyQueryFrom(url), "csv"), "text/csv; charset=utf-8");
      }
      const jobicyMatch = urlPath.match(/^\/api\/jobicy\/profiles\/(\d+)$/);
      if (jobicyMatch) {
        const id = Number(jobicyMatch[1]);
        if (req.method === "GET") {
          const found = getJobicyProfile(db, id);
          if (!found) return send(res, 404, { error: "Not found" });
          return send(res, 200, found);
        }
        if (req.method === "PATCH") {
          try {
            const body = await readJson(req);
            return send(res, 200, { ok: true, ...updateJobicyProfile(db, id, body) });
          } catch (e) {
            const message = (e as Error).message;
            return send(res, message === "Profile not found" ? 404 : 400, { error: message });
          }
        }
      }

      if (req.method === "GET" && urlPath === "/api/substack/feeds") return send(res, 200, { feeds: listFeeds(db) });
      if (req.method === "POST" && urlPath === "/api/substack/feeds") {
        try {
          const body = await readJson(req);
          if (typeof body.url !== "string" || !body.url.trim()) throw Error("Substack URL required");
          const imported = await importSubstackSource(db, body.url);
          return send(res, 200, { imported, feeds: listFeeds(db) });
        } catch (e) {
          return send(res, 400, { error: (e as Error).message });
        }
      }
      const feedMatch = urlPath.match(/^\/api\/substack\/feeds\/(\d+)$/);
      if (feedMatch && req.method === "DELETE") {
        try {
          return send(res, 200, removeFeed(db, Number(feedMatch[1])));
        } catch (e) {
          return send(res, 404, { error: (e as Error).message });
        }
      }
      if (req.method === "POST" && urlPath === "/api/substack/import") {
        try {
          const body = await readJson(req);
          if (typeof body.url === "string" && body.url.trim()) return send(res, 200, await importSubstackSource(db, body.url));
          return send(res, 200, { results: await reimportStoredPublications(db) });
        } catch (e) {
          return send(res, 400, { error: (e as Error).message });
        }
      }
      if (req.method === "POST" && (urlPath === "/api/substack/search" || urlPath === "/api/substack/fetch")) {
        try {
          const body = await readJson(req);
          if (typeof body.query !== "string" || !body.query.trim()) throw Error("Search query required");
          return send(res, 200, await fetchSubstackSearch(db, body.query));
        } catch (e) {
          return send(res, 400, { error: (e as Error).message });
        }
      }
      if (req.method === "GET" && urlPath === "/api/substack/profiles") return send(res, 200, listSubstackProfiles(db, substackQueryFrom(url)));
      if (req.method === "GET" && urlPath === "/api/substack/export/json") {
        return send(res, 200, exportSubstack(db, substackQueryFrom(url), "json"), "application/json; charset=utf-8");
      }
      if (req.method === "GET" && urlPath === "/api/substack/export/csv") {
        return send(res, 200, exportSubstack(db, substackQueryFrom(url), "csv"), "text/csv; charset=utf-8");
      }
      if (req.method === "GET" && urlPath === "/api/substack/export/xlsx") {
        return send(res, 200, exportSubstack(db, substackQueryFrom(url), "xlsx"), "application/vnd.ms-excel");
      }
      const substackMatch = urlPath.match(/^\/api\/substack\/profiles\/(\d+)(?:\/(verify))?$/);
      if (substackMatch) {
        const id = Number(substackMatch[1]);
        if (req.method === "GET" && !substackMatch[2]) {
          const found = getSubstackProfile(db, id);
          if (!found) return send(res, 404, { error: "Not found" });
          return send(res, 200, found);
        }
        if (req.method === "PATCH" && !substackMatch[2]) {
          try {
            const body = await readJson(req);
            return send(res, 200, { ok: true, ...updateSubstackProfile(db, id, body) });
          } catch (e) {
            const message = (e as Error).message;
            return send(res, message === "Profile not found" ? 404 : 400, { error: message });
          }
        }
        if (req.method === "POST" && substackMatch[2] === "verify") {
          try {
            return send(res, 200, await verifySubstackProfile(db, id));
          } catch (e) {
            return send(res, 400, { error: (e as Error).message });
          }
        }
      }

      if (req.method === "GET" && (urlPath === "/" || urlPath === "/index.html" || urlPath === "/hn" || urlPath === "/hn/" || urlPath === "/hackernews" || urlPath === "/hackernews/")) {
        const latest = latestPeriod(db);
        if (latest) {
          res.writeHead(302, { location: periodPagePath(latest), "cache-control": "no-store" });
          return res.end();
        }
      }

      if (req.method === "GET" && periodRoute && !periodRoute.api && !periodRoute.candidate && !periodRoute.site) {
        res.writeHead(302, { location: periodPagePath(periodRoute.period), "cache-control": "no-store" });
        return res.end();
      }

      if (req.method === "GET" && /^\/hackernews\//i.test(urlPath) && periodRoute && !periodRoute.api) {
        res.writeHead(302, { location: periodPagePath(periodRoute.period), "cache-control": "no-store" });
        return res.end();
      }

      if (req.method === "GET") {
        const sitePage = parseSitePagePath(urlPath);
        if ((periodRoute && !periodRoute.api && !periodRoute.candidate) || sitePage) {
          const file = staticFile("/");
          if (file) return send(res, 200, file.body, file.type);
        }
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
