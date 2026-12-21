import { normalizeUrl } from "../lib/normalize.ts";

export type SubstackSource = {
  inputUrl: string;
  kind: "profile" | "publication" | "feed";
  username: string | null;
  publicationHost: string | null;
  publicationUrl: string | null;
  feedUrl: string | null;
  profileUrl: string | null;
};

function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return "";
  }
}

export function isIgnoredWebsite(url: string) {
  const host = hostOf(normalizeUrl(url) || url);
  if (!host) return true;
  return /(^|\.)substack\.com$|(^|\.)substackcdn\.com$|(^|\.)amazonaws\.com$|github\.com$|linkedin\.com$|twitter\.com$|x\.com$|facebook\.com$/.test(host);
}

export function publicationFeedUrl(publicationUrl: string) {
  const normalized = normalizeUrl(publicationUrl);
  if (!normalized) return "";
  const url = new URL(normalized);
  url.pathname = "/feed";
  url.search = "";
  url.hash = "";
  return url.toString();
}

export function publicationAboutUrl(publicationUrl: string) {
  const normalized = normalizePublicationUrl(publicationUrl);
  if (!normalized) return "";
  return normalized.replace(/\/?$/, "/") + "about";
}

export function normalizeSubstackUsername(value: string) {
  return String(value || "")
    .trim()
    .replace(/^@/, "")
    .replace(/^https?:\/\/(?:www\.)?substack\.com\/@/i, "")
    .split(/[/?#]/)[0]
    .toLowerCase();
}

export function normalizeSubstackProfileUrl(value: string) {
  const username = normalizeSubstackUsername(value);
  return username ? "https://substack.com/@" + username : "";
}

export function normalizePublicationUrl(value: string) {
  const normalized = normalizeUrl(value);
  if (!normalized) return "";
  const url = new URL(normalized);
  url.pathname = "/";
  url.search = "";
  url.hash = "";
  return url.toString();
}

export function parseSubstackUrl(raw: string): SubstackSource {
  const inputUrl = normalizeUrl(raw);
  if (!inputUrl) throw Error("Invalid Substack URL");
  const url = new URL(inputUrl);
  const host = hostOf(inputUrl);
  const path = url.pathname.replace(/\/+$/, "") || "/";

  const profile = path.match(/^\/@([A-Za-z0-9._-]+)$/);
  if (host === "substack.com" && profile) {
    const username = profile[1].toLowerCase();
    return {
      inputUrl,
      kind: "profile",
      username,
      publicationHost: null,
      publicationUrl: null,
      feedUrl: null,
      profileUrl: "https://substack.com/@" + username,
    };
  }

  if (host.endsWith(".substack.com") && host !== "substack.com") {
    const publicationUrl = "https://" + host + "/";
    const feed = path === "/feed" || path.endsWith("/feed");
    return {
      inputUrl,
      kind: feed ? "feed" : "publication",
      username: host.replace(/\.substack\.com$/, ""),
      publicationHost: host,
      publicationUrl,
      feedUrl: publicationFeedUrl(publicationUrl),
      profileUrl: null,
    };
  }

  if (path === "/feed" || path.endsWith("/feed")) {
    const publicationUrl = url.origin + "/";
    return {
      inputUrl,
      kind: "feed",
      username: null,
      publicationHost: host,
      publicationUrl,
      feedUrl: publicationFeedUrl(publicationUrl),
      profileUrl: null,
    };
  }

  if (url.protocol === "https:" || url.protocol === "http:") {
    const publicationUrl = url.origin + "/";
    return {
      inputUrl,
      kind: "publication",
      username: null,
      publicationHost: host,
      publicationUrl,
      feedUrl: publicationFeedUrl(publicationUrl),
      profileUrl: null,
    };
  }

  throw Error("URL is not a Substack profile, publication, or RSS feed");
}

export function extractPublicationFromHtml(html: string) {
  const text = String(html || "");
  const links = [...text.matchAll(/https?:\/\/([a-z0-9-]+\.substack\.com)(?:\/[^\s"'<>]*)?/gi)];
  for (const match of links) {
    const host = match[1].toLowerCase();
    if (host === "www.substack.com") continue;
    return "https://" + host + "/";
  }
  return "";
}

export function extractPublicLinks(text: string) {
  const blob = String(text || "");
  const github = blob.match(/https?:\/\/(?:www\.)?github\.com\/[A-Za-z0-9-]+/i)?.[0] || null;
  const linkedin = blob.match(/https?:\/\/(?:www\.)?linkedin\.com\/in\/[A-Za-z0-9_%-]+/i)?.[0] || null;
  const urls = [...blob.matchAll(/https?:\/\/[^\s"'<>]+/gi)].map((m) => normalizeUrl(m[0])).filter(Boolean);
  const website = urls.find((url) => !isIgnoredWebsite(url)) || null;
  return { github, linkedin, website };
}
