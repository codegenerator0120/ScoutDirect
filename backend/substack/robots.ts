import { requestText } from "../lib/http.ts";

const cache = new Map<string, { at: number; body: string }>();
const ttlMs = 6 * 60 * 60 * 1000;

function allowedByRobots(body: string, pathname: string) {
  const lines = String(body || "").split(/\r?\n/);
  let applies = false;
  const disallows: string[] = [];
  for (const raw of lines) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const [key, ...rest] = line.split(":");
    const value = rest.join(":").trim();
    if (/^user-agent$/i.test(key)) {
      applies = value === "*" || /scoutdirect/i.test(value);
      continue;
    }
    if (applies && /^disallow$/i.test(key) && value) disallows.push(value);
  }
  return !disallows.some((rule) => rule === "/" || pathname.startsWith(rule));
}

export async function assertRobotsAllowed(targetUrl: string, getText: (url: string) => Promise<string> = requestText) {
  const url = new URL(targetUrl);
  const robotsUrl = url.origin + "/robots.txt";
  const cached = cache.get(url.origin);
  let body = cached && Date.now() - cached.at < ttlMs ? cached.body : "";
  if (!body) {
    try {
      body = await getText(robotsUrl);
      cache.set(url.origin, { at: Date.now(), body });
    } catch {
      return;
    }
  }
  if (!allowedByRobots(body, url.pathname || "/")) {
    throw Error("robots.txt disallows " + url.pathname + " on " + url.hostname);
  }
}

export function resetRobotsCache() {
  cache.clear();
}
