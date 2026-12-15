import {existsSync} from "node:fs";
import {loadEnvFile} from "node:process";
if(import.meta.main && existsSync(".env")) loadEnvFile(".env");
import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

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
export async function discover(get: RequestJSON, months: number) {
  const base = "https://hn.algolia.com/api/v1/";
  const list = await get(
    base + "search_by_date?tags=story,author_whoishiring&hitsPerPage=100",
  );
  const threads = list.hits
    .filter((h: any) => /who wants to be hired/i.test(h.title))
    .slice(0, months);
  if (!threads.length) throw Error("No HN threads found");
  const posts: Post[] = [];
  for (const h of threads) {
    console.log(h.title);
    const thread = await get(base + "items/" + h.objectID);
    if (!thread.children?.length)
      throw Error("No comments returned for " + h.title);
    for (const c of thread.children)
      if (c.author && c.text)
        posts.push({
          author: c.author,
          id: String(c.id),
          text: c.text,
          date: c.created_at,
        });
  }
  return posts.sort((a, b) => b.date.localeCompare(a.date));
}
export async function processPosts(
  posts: Post[],
  get: RequestJSON,
  limit: number,
) {
  const rows = [],
    seen: Index = new Map();
  let calls = 0,
    exhausted = false;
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
      github: handles.join(", "),
      gh,
      repos,
      linkedin: values("linkedin").join(", "),
      li,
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
export function renderReport(data: { demo: boolean; rows: unknown; total: number; at: string }) {
  return readFileSync(new URL("./template.html", import.meta.url), "utf8").replace(
    "/*DATA*/",
    () => JSON.stringify(data).replaceAll("<", "\\u003c"),
  );
}
export async function runScan(options: { demo?: boolean; out?: string | null; months?: number; maxGithub?: number } = {}) {
  const demo = options.demo ?? false;
  if (!demo) console.log("Searching Hacker News...");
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
          "<p>github.com/sample-" +
          x +
          " linkedin.com/in/sample-" +
          x,
      }))
    : await discover(request, setting("MONTHS", 1, 24, options.months));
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
  );
  const data = { demo, rows, total: posts.length, at: new Date().toISOString() };
  const html = renderReport(data);
  const out = options.out === undefined ? (demo ? "demo.html" : "report.html") : options.out;
  if (out) {
    writeFileSync(out + ".tmp", html, { mode: 0o600 });
    renameSync(out + ".tmp", out);
  }
  console.log(rows.length, "candidates" + (out ? " in " + out : ""));
  return { ...data, html };
}
if (import.meta.main)
  runScan({ demo: process.argv.includes("--demo") }).catch((e) => {
    console.error("Scan stopped. No new report.", e.message);
    process.exitCode = 1;
  });

