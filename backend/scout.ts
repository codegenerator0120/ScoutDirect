import {existsSync} from "node:fs";
import {loadEnvFile} from "node:process";
if(import.meta.main && existsSync(".env")) loadEnvFile(".env");
import { writeFileSync, renameSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { profileLinks } from "./db.ts";

type Index = Map<string, Set<string>>;
type RequestJSON = (url: string, options?: RequestInit) => Promise<any>;
const env = process.env;
async function request(url: string, options: RequestInit = {}) {
  for (let i = 0; ; i++) {
    const r = await fetch(url, {
      ...options,
      redirect: "error",
      signal: AbortSignal.timeout(90000),
    });
    if (r.ok) return r.json();
    if (r.status === 403 && r.headers.get("x-ratelimit-remaining") === "0")
      throw Error("GitHub quota exhausted");
    if (i < 3 && (r.status === 429 || r.status >= 500)) {
      await sleep(r.status === 429 ? 61000 : 2000 * (i + 1));
      continue;
    }
    throw Error(new URL(url).hostname + " HTTP " + r.status);
  }
}
const emails = (s: string) => [
  ...new Set(
    s.toLowerCase().match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g) || [],
  ),
];
export function ids(s: string) {
  const keys = emails(s).map((e) => "email:" + e);
  for (const [kind, re] of [
    [
      "github",
      /(?<![\w.-])(?:www\.)?github\.com\/([a-z0-9-]+)(?=\/|[?#\s"'<>),;]|$)/gi,
    ],
    ["linkedin", /(?<![\w.-])(?:[a-z]{2,3}\.)?linkedin\.com\/in\/([\w%-]+)/gi],
    [
      "upwork",
      /(?<![\w.-])(?:www\.)?upwork\.com\/freelancers\/(?:~|%7e)?([\w-]+)/gi,
    ],
    ["hn", /news\.ycombinator\.com\/user\?id=([\w-]+)/gi],
  ] as const)
    for (const m of s.matchAll(re)) {
      if (
        kind === "github" &&
        /^(orgs|topics|search|features|settings|marketplace|sponsors|users)$/i.test(
          m[1],
        )
      )
        continue;
      keys.push(kind + ":" + (kind === "hn" ? m[1] : m[1].toLowerCase()));
    }
  for (const m of s.matchAll(/(?<![\w~])~?(01[a-f0-9]{16})(?!\w)/gi))
    keys.push("upwork:" + m[1].toLowerCase());
  return [...new Set(keys)];
}
function add(index: Index, keys: string[], place: string) {
  for (const k of keys) {
    if (!index.has(k)) index.set(k, new Set());
    index.get(k)!.add(place);
  }
}
const stateNames =
  "Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming";
const states =
  "AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC".split(
    " ",
  );
export function us(s: string) {
  if (
    /\b(?:US|USA|United States)\b/i.test(s.replace(/U\.S\.A?\.?/gi, "USA")) &&
    !/\b(?:hours|timezone|time zone|clients|citizen|working|relocate|only|overlap)\b/i.test(
      s,
    )
  )
    return true;
  if (
    /\b(Canada|Ontario|India|UK|Europe|BC|Australia|Mexico City|Tbilisi|Germany|France)\b/i.test(
      s,
    )
  )
    return false;
  return (
    new RegExp(
      "\\b(" +
        stateNames.replace("|Georgia", "") +
        "|NYC|San Francisco|Los Angeles|Seattle|Boston|Chicago|Austin|Denver|Brooklyn)\\b",
      "i",
    ).test(s) || states.some((x) => s.endsWith(", " + x))
  );
}
export type FoundLink = { kind: "resume" | "portfolio" | "site" | "other"; url: string };
const trackedHost = /(?:^|\.)(?:github\.com|linkedin\.com|news\.ycombinator\.com|twitter\.com|x\.com)$/i;
function cleanUrl(raw: string) {
  try {
    const url = new URL(raw.replace(/[),.;\]]+$/g, ""));
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    url.hash = "";
    return url.toString();
  } catch {
    return "";
  }
}
function urlsIn(text: string) {
  return [...text.matchAll(/https?:\/\/[^\s<>"']+/gi)].map((m) => cleanUrl(m[0])).filter(Boolean);
}
export function findLinks(body: string) {
  const found: FoundLink[] = [];
  const seen = new Set<string>();
  const add = (kind: FoundLink["kind"], url: string) => {
    let host = "";
    try {
      host = new URL(url).hostname;
    } catch {
      return;
    }
    if (trackedHost.test(host) || seen.has(url)) return;
    seen.add(url);
    found.push({ kind, url });
  };
  for (const line of body.split("\n")) {
    const label = line.match(/^\s*(resume|cv|portfolio|website|web site|personal site|blog|homepage)\s*[:|-]\s*(.+)$/i);
    if (!label) continue;
    const kind = /resume|^cv$/i.test(label[1]) ? "resume" : /portfolio/i.test(label[1]) ? "portfolio" : "site";
    for (const url of urlsIn(label[2])) add(kind, url);
  }
  for (const url of urlsIn(body)) {
    const kind = /resume|\/cv(?:\.|\/|$)/i.test(url) ? "resume" : /portfolio/i.test(url) ? "portfolio" : "other";
    add(kind, url);
  }
  return found;
}
export function linkLine(links: FoundLink[]) {
  const name = { resume: "Resume", portfolio: "Portfolio", site: "Site", other: "Other" };
  return links.map((link) => name[link.kind] + " " + link.url).join("\n");
}
export function pageTarget(links: FoundLink[]) {
  return links.find((link) => link.kind === "resume") || links.find((link) => link.kind === "portfolio") || links.find((link) => link.kind === "site") || null;
}
function blockedHost(host: string) {
  const name = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (name === "localhost" || name.endsWith(".local") || name.endsWith(".internal") || name === "0.0.0.0" || name === "::1") return true;
  const parts = name.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return false;
  const [a, b] = parts;
  return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}
export function analyzePage(html: string) {
  const title = (html.match(/<title[^>]*>([^<]*)/i)?.[1] || "").replace(/\s+/g, " ").trim().slice(0, 80);
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
  const found = emails(text).filter((email) => !/noreply|no-reply/i.test(email)).slice(0, 3);
  const signals = ["experience", "education", "skills", "employment", "projects"].filter((word) => new RegExp("\\b" + word + "\\b", "i").test(text));
  const note = [
    title,
    signals.length ? "mentions " + signals.join(", ") : "no resume headings",
    found.length ? found.length + " email" + (found.length === 1 ? "" : "s") + " on page" : "",
  ].filter(Boolean).join(" · ");
  return { note, emails: found };
}
export async function inspectLink(url: string) {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { note: "Skipped unreadable link", emails: [] as string[] };
  }
  if (parsed.protocol !== "https:" || blockedHost(parsed.hostname)) return { note: "Open the link to review", emails: [] as string[] };
  if (/(?:^|\.)(?:drive\.google\.com|docs\.google\.com|dropbox\.com)$/i.test(parsed.hostname) || /\.pdf$/i.test(parsed.pathname))
    return { note: "Hosted file, open the link to review", emails: [] as string[] };
  const response = await fetch(parsed.toString(), {
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
    headers: { accept: "text/html,application/xhtml+xml" },
  });
  if (response.status >= 300 && response.status < 400) return { note: "Redirect, open the link to review", emails: [] as string[] };
  if (!response.ok) return { note: "Page HTTP " + response.status, emails: [] as string[] };
  const type = response.headers.get("content-type") || "";
  if (type.includes("pdf")) return { note: "PDF resume, open the link to review", emails: [] as string[] };
  if (type && !type.includes("html") && !type.includes("text")) return { note: "File link, open the link to review", emails: [] as string[] };
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  if (!reader) return { note: "Page had no readable text", emails: [] as string[] };
  while (true) {
    const step = await reader.read();
    if (step.done) break;
    size += step.value.length;
    if (size > 400000) {
      await reader.cancel();
      return { note: "Page too large to read", emails: [] as string[] };
    }
    chunks.push(step.value);
  }
  return analyzePage(new TextDecoder().decode(Buffer.concat(chunks)));
}
export function parse(raw: string) {
  const body = raw
    .replace(/<(?:p|br|pre|li)\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&#(?:x([\da-f]+)|(\d+));/gi, (_, hex, dec) =>
      String.fromCharCode(hex ? parseInt(hex, 16) : Number(dec)),
    )
    .replaceAll("&amp;", "&")
    .replaceAll("&nbsp;", " ")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .trim();
  const location =
    body
      .match(
        /^\s*(?:current )?(?:location|based in)\s*[:|-]?\s*([^\n|;]+)/im,
      )?.[1]
      ?.split(/\s+(?:remote|willing|technologies|email)\s*:/i)[0]
      .trim() || "";
  const links = [...raw.matchAll(/href=["']([^"']+)/gi)]
    .map((m) => m[1])
    .join(" ");
  const keys = ids(body + " " + links);
  return { body, location, keys };
}
type Post = { author: string; id: string; text: string; date: string };
const hn = "https://hn.algolia.com/api/v1/";
const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function postsFrom(thread: any) {
  const posts: Post[] = [];
  for (const c of thread.children || [])
    if (c?.author && c?.text) posts.push({ author: c.author, id: String(c.id), text: c.text, date: c.created_at });
  return posts;
}
export function periodKey(year: number, month: number) {
  const newest = new Date().getUTCFullYear() + 1;
  if (!Number.isInteger(year) || year < 2011 || year > newest) throw Error("Invalid year");
  if (!Number.isInteger(month) || month < 1 || month > 12) throw Error("Invalid month");
  return { year, month, key: year + "-" + String(month).padStart(2, "0"), label: monthNames[month - 1] + " " + year };
}
export async function discover(get: RequestJSON, months: number) {
  const list = await get(hn + "search_by_date?tags=story,author_whoishiring&hitsPerPage=100");
  const threads = list.hits.filter((h: any) => /who wants to be hired/i.test(h.title)).slice(0, months);
  if (!threads.length) throw Error("No HN threads found");
  const posts: Post[] = [];
  for (const h of threads) {
    console.log(h.title);
    const thread = await get(hn + "items/" + h.objectID);
    if (!thread.children?.length) throw Error("No comments returned for " + h.title);
    posts.push(...postsFrom(thread));
  }
  return posts.sort((a, b) => b.date.localeCompare(a.date));
}
export async function discoverMonth(get: RequestJSON, year: number, month: number) {
  const period = periodKey(year, month);
  const start = Math.floor(Date.UTC(period.year, period.month - 1, 1) / 1000);
  const end = Math.floor(Date.UTC(period.year, period.month, 1) / 1000);
  const list = await get(
    hn +
      "search_by_date?tags=story,author_whoishiring&hitsPerPage=20&numericFilters=" +
      encodeURIComponent("created_at_i>" + start + ",created_at_i<" + end),
  );
  const hits = (list.hits || []).filter((h: any) => /who wants to be hired/i.test(h.title || ""));
  const hit = hits.find((h: any) => String(h.title).includes(period.label)) || hits[0];
  if (!hit) return [];
  console.log(hit.title);
  const thread = await get(hn + "items/" + hit.objectID);
  if (!thread.children?.length) throw Error("No comments returned for " + hit.title);
  return postsFrom(thread).sort((a, b) => b.date.localeCompare(a.date));
}
export async function processPosts(
  posts: Post[],
  get: RequestJSON,
  limit: number,
  options: { pages?: boolean; maxPages?: number } = {},
) {
  const rows = [],
    seen: Index = new Map();
  let calls = 0,
    pageCalls = 0,
    exhausted = false;
  const readPages = options.pages !== false;
  const maxPages = options.maxPages ?? 40;
  for (const p of posts) {
    const { body, keys, location } = parse(p.text);
    if (
      !us(location) ||
      !/\b(engineer\w*|developer\w*|software|programmer|devops|python|react|typescript|javascript|rust|golang|backend|frontend|full[ -]?stack|C\+\+|Java|Kubernetes)\b/i.test(
        body,
      )
    )
      continue;
    keys.push("hn:" + p.author);
    const values = (type: string) =>
      keys
        .filter((k) => k.startsWith(type + ":"))
        .map((k) => k.slice(type.length + 1));
    const matches = () =>
      keys.flatMap((k) =>
        [...(seen.get(k) || [])].map(
          (place) => k + " • " + place,
        ),
      );
    const handles = values("github"),
      links = values("linkedin");
    const github = handles.length === 1 ? handles[0] : "";
    const contact = values("email").filter(
      (e) => !/(?:noreply|no-reply|example\.(com|net|org)$)/i.test(e),
    );
    let gh = handles.length ? "Multiple accounts, review" : "No GitHub link",
      li = links.length ? "HN link only" : "No LinkedIn link",
      repos = "",
      profileEmail = "";
    if (!matches().length && github) {
      gh = exhausted ? "GitHub quota exhausted" : "Check limit reached";
      if (!exhausted && calls < limit) {
        calls++;
        gh = "Account unconfirmed";
        const path = "https://api.github.com/users/" + github;
        try {
          const u = await get(path);
          if (u.type !== "User" || u.login.toLowerCase() !== github)
            throw Error("Account mismatch");
          gh = "Account found · " + u.public_repos + " public repos";
          if (u.email && !/noreply|no-reply/i.test(u.email)) {
            profileEmail = u.email.toLowerCase();
            if (!contact.includes(profileEmail))
              keys.push("email:" + profileEmail);
          }
          if (!matches().length) {
            const social = await get(path + "/social_accounts").catch((err) => {
              if (err.message === "GitHub quota exhausted") throw err;
              li += " · comparison unavailable";
              return [];
            });
            const urls = ids(social.map((x: any) => x.url).join(" ")).filter(
              (x) => x.startsWith("linkedin:"),
            );
            if (urls.length) {
              li = links.length
                ? links.length === 1 &&
                  urls.length === 1 &&
                  urls[0] === "linkedin:" + links[0]
                  ? "Same link on HN and GitHub"
                  : "Compare links manually"
                : "GitHub link only";
              for (const url of urls) if (!keys.includes(url)) keys.push(url);
            }
          }
          if (!matches().length) {
            const list = await get(
              path + "/repos?sort=pushed&per_page=30&type=owner",
            );
            repos =
              list
                .filter((x: any) => !x.fork && !x.archived)
                .slice(0, 3)
                .map(
                  (x: any) =>
                    x.name +
                    " (" +
                    (x.language || "other") +
                    ", " +
                    (x.pushed_at || "").slice(0, 10) +
                    ")",
                )
                .join(", ") || "No original active repos in sample";
          }
        } catch (e) {
          const message = (e as Error).message;
          if (message === "GitHub quota exhausted") exhausted = true;
          gh += " · " + message;
        }
      }
    }
    const found = findLinks(body);
    const target = pageTarget(found);
    let linkNote = "",
      pageEmail = "";
    if (readPages && target && !matches().length && pageCalls < maxPages) {
      pageCalls++;
      try {
        const inspected = await inspectLink(target.url);
        linkNote = inspected.note;
        pageEmail = inspected.emails.filter((email) => !contact.includes(email)).join(", ");
      } catch (e) {
        linkNote = "Page not read · " + (e as Error).message;
      }
    } else if (target && !readPages) linkNote = "Not fetched";
    const hits = matches();
    if (hits.length && github && gh === "Multiple accounts, review")
      gh = "Skipped after match";
    const status = hits.length
      ? "Repeated in run"
      : contact.length === 1
        ? "Review"
        : "Check contact";
    rows.push({
      status,
      author: p.author,
      location,
      date: p.date.slice(0, 10),
      email: contact.join(", "),
      profileEmail,
      github: profileLinks("github", handles.join(", ")),
      gh,
      repos,
      linkedin: profileLinks("linkedin", values("linkedin").join(", ")),
      li,
      links: linkLine(found),
      linkNote,
      pageEmail,
      match: hits.join("\n"),
      source: "https://news.ycombinator.com/item?id=" + p.id,
      body,
    });
    add(seen, keys, "HN comment " + p.id);
  }
  return rows;
}
function setting(k: string, d: number, max: number, override?: number) {
  const n = override ?? Number(env[k] || d);
  if (!Number.isInteger(n) || n < 1 || n > max) throw Error("Invalid " + k);
  return n;
}
export async function runScan(options: { demo?: boolean; out?: string | null; months?: number; maxGithub?: number; year?: number; month?: number } = {}) {
  const demo = options.demo ?? false;
  if (!demo) console.log("Searching Hacker News...");
  let period = "";
  const posts = demo
    ? ["a", "b", "c"].map((x, i) => ({
        author: "sample-" + x,
        id: String(i),
        date: "2026-12-01",
        text:
          "Location: " +
          ["Denver, CO", "Seattle, WA", "Boston, MA"][i] +
          "<p>Software engineer · " +
          ["React, TypeScript · Contract", "Python, AWS", "Go, Kubernetes"][i] +
          (i === 2 ? "" : "<p>Contact: sample-" + x + "@example.invalid") +
          "<p>Resume: https://example.invalid/" + x + "/resume" +
          "<p>github.com/sample-" +
          x +
          " linkedin.com/in/sample-" +
          x,
      }))
    : options.year || options.month
      ? ((period = periodKey(Number(options.year), Number(options.month)).key), await discoverMonth(request, Number(options.year), Number(options.month)))
      : await discover(request, setting("MONTHS", 1, 24, options.months));
  if (!demo && !period) period = posts[0]?.date?.slice(0, 7) || "";
  const git: RequestJSON = async (url) => {
    if (demo)
      return url.includes("/repos?")
        ? [{ name: "demo", language: "TypeScript", pushed_at: "2026-11-02" }]
        : url.endsWith("social_accounts")
          ? [{ url: "https://linkedin.com/in/" + url.split("/")[4] }]
          : { login: url.split("/")[4], type: "User", public_repos: 7 };
    await sleep(500);
    return request(url, {
      headers: env.GITHUB_TOKEN
        ? { Authorization: "Bearer " + env.GITHUB_TOKEN }
        : {},
    });
  };
  const rows = await processPosts(
    posts,
    git,
    setting("MAX_GITHUB", env.GITHUB_TOKEN ? 200 : 18, 1000, options.maxGithub),
    { pages: !demo, maxPages: setting("MAX_PAGES", 40, 200) },
  );
  const data = { demo, rows, total: posts.length, at: new Date().toISOString(), ...(period ? { period } : {}) };
  const out = options.out === undefined ? (demo ? null : "report.json") : options.out;
  if (out) {
    writeFileSync(out + ".tmp", JSON.stringify(data), { mode: 0o600 });
    renameSync(out + ".tmp", out);
  }
  console.log(rows.length, "candidates" + (out ? " in " + out : ""));
  return data;
}
if (import.meta.main)
  runScan({ demo: process.argv.includes("--demo") }).catch((e) => {
    console.error("Scan stopped. No new report.", e.message);
    process.exitCode = 1;
  });

