import { setTimeout as sleep } from "node:timers/promises";

export type JsonGetter = (url: string, options?: RequestInit) => Promise<any>;

const defaultHeaders = {
  accept: "application/json",
  "user-agent": "ScoutDirect/1.0 (+local research; respect robots and rate limits)",
};

export async function requestText(url: string, options: RequestInit = {}, retries = 3): Promise<string> {
  for (let i = 0; ; i++) {
    const response = await fetch(url, {
      ...options,
      redirect: "follow",
      signal: options.signal || AbortSignal.timeout(30000),
      headers: {
        accept: "application/rss+xml, application/xml, text/xml, text/html;q=0.8, */*;q=0.5",
        "user-agent": defaultHeaders["user-agent"],
        ...(options.headers || {}),
      },
    });
    if (response.ok) return await response.text();
    if (i < retries && (response.status === 429 || response.status >= 500)) {
      const retryAfter = Number(response.headers.get("retry-after") || 0);
      const wait = response.status === 429 ? Math.max(retryAfter * 1000, 5000 * 2 ** i) : 1000 * 2 ** i;
      await sleep(wait);
      continue;
    }
    throw Error(new URL(url).hostname + " HTTP " + response.status);
  }
}

export async function requestJson(url: string, options: RequestInit = {}, retries = 3): Promise<any> {
  for (let i = 0; ; i++) {
    const response = await fetch(url, {
      ...options,
      redirect: "error",
      signal: options.signal || AbortSignal.timeout(90000),
      headers: { ...defaultHeaders, ...(options.headers || {}) },
    });
    if (response.ok) {
      const text = await response.text();
      if (!text) return null;
      try {
        return JSON.parse(text);
      } catch {
        throw Error(new URL(url).hostname + " returned non-JSON");
      }
    }
    if (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0") {
      throw Error("GitHub quota exhausted");
    }
    if (i < retries && (response.status === 429 || response.status >= 500)) {
      const retryAfter = Number(response.headers.get("retry-after") || 0);
      const wait = response.status === 429 ? Math.max(retryAfter * 1000, 61000) : 2000 * (i + 1);
      await sleep(wait);
      continue;
    }
    throw Error(new URL(url).hostname + " HTTP " + response.status);
  }
}

export function withHeaders(headers: Record<string, string>): JsonGetter {
  return (url, options = {}) => requestJson(url, { ...options, headers: { ...headers, ...(options.headers as Record<string, string> || {}) } });
}
