import { classifyLocation } from "../lib/location.ts";
import { normalizeGithub, normalizeLinkedin, normalizeUrl } from "../lib/normalize.ts";
import { jobicyProfileUrl } from "./urls.ts";

export type JobicyListingCard = {
  jobicyId: string;
  profileUrl: string;
  fullName: string;
  jobTitle: string;
  location: string;
  bio: string;
  skills: string;
  availability: string;
  experienceLevel: string;
};

export type JobicyProfilePage = JobicyListingCard & {
  memberSince: string;
  github: string;
  linkedin: string;
  portfolio: string;
  workPreference: string;
  salary: string;
};

const monthIndex: Record<string, string> = {
  jan: "01",
  feb: "02",
  mar: "03",
  apr: "04",
  may: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  oct: "10",
  nov: "11",
  dec: "12",
};

export function decodeHtml(value: string) {
  return String(value || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCharCode(parseInt(code, 16)));
}

export function textOf(html: string) {
  return decodeHtml(String(html || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
}

function firstMatch(html: string, pattern: RegExp) {
  const match = html.match(pattern);
  return match ? match[1] : "";
}

export function parseMemberSince(raw: string) {
  const match = String(raw || "").match(/(\d{1,2})\s+([A-Za-z]{3,})\s+(\d{4})/);
  if (!match) return "";
  const month = monthIndex[match[2].slice(0, 3).toLowerCase()];
  if (!month) return "";
  return match[3] + "-" + month + "-" + String(match[1]).padStart(2, "0");
}

const usStateNames = new Set([
  "alabama", "alaska", "arizona", "arkansas", "california", "colorado", "connecticut", "delaware", "florida", "georgia",
  "hawaii", "idaho", "illinois", "indiana", "iowa", "kansas", "kentucky", "louisiana", "maine", "maryland", "massachusetts",
  "michigan", "minnesota", "mississippi", "missouri", "montana", "nebraska", "nevada", "new hampshire", "new jersey",
  "new mexico", "new york", "north carolina", "north dakota", "ohio", "oklahoma", "oregon", "pennsylvania", "rhode island",
  "south carolina", "south dakota", "tennessee", "texas", "utah", "vermont", "virginia", "washington", "west virginia",
  "wisconsin", "wyoming", "district of columbia",
]);
const usStateCodes = new Set(["AL","AK","AZ","AR","CA","CO","CT","DE","DC","FL","GA","HI","ID","IL","IN","IA","KS","KY","LA","ME","MD","MA","MI","MN","MS","MO","MT","NE","NV","NH","NJ","NM","NY","NC","ND","OH","OK","OR","PA","RI","SC","SD","TN","TX","UT","VT","VA","WA","WV","WI","WY"]);
const usCountry = /^(united states(?: of america)?|usa|u\.s\.a?\.?)$/i;

function isUsRegion(value: string) {
  const text = value.trim();
  return usStateCodes.has(text.toUpperCase()) || usStateNames.has(text.toLowerCase());
}

export function classifyJobicyLocation(raw: string) {
  const text = String(raw || "").trim();
  const parsed = classifyLocation(text);
  if (!text) {
    return { location: "", locationStatus: "unknown", country: null as string | null, state: null as string | null, city: null as string | null };
  }
  if (/\b(?:united states(?: of america)?|usa)\b/i.test(text)) {
    return {
      location: text,
      locationStatus: "confirmed_us",
      country: "United States",
      state: parsed.state,
      city: parsed.city,
    };
  }
  const parts = text.split(",").map((part) => part.trim()).filter(Boolean);
  const last = parts[parts.length - 1] || "";
  const city = parts.length > 1 ? parts[0] : parsed.city;
  if (parts.length > 1 && usCountry.test(last)) {
    return { location: text, locationStatus: "confirmed_us", country: "United States", state: parsed.state, city };
  }
  if (parts.length > 1 && isUsRegion(last) && last.toLowerCase() !== "georgia") {
    return { location: text, locationStatus: "confirmed_us", country: "United States", state: parsed.state, city };
  }
  if (parts.length > 1 && last.toLowerCase() === "georgia" && parsed.classification === "explicit_us" && parsed.city) {
    return { location: text, locationStatus: "confirmed_us", country: "United States", state: "GA", city: parsed.city };
  }
  if (parts.length > 1) {
    return { location: text, locationStatus: "outside_us", country: last, state: null, city };
  }
  if (last.toLowerCase() === "georgia") {
    return { location: text, locationStatus: "outside_us", country: "Georgia", state: null, city: null };
  }
  if (isUsRegion(last) || parsed.classification === "explicit_us" || parsed.classification === "probable_us") {
    return { location: text, locationStatus: "confirmed_us", country: "United States", state: parsed.state, city: parsed.city };
  }
  if (parsed.classification === "non_us" || last) {
    return { location: text, locationStatus: last ? "outside_us" : "unknown", country: last || null, state: null, city: parsed.city };
  }
  return { location: text, locationStatus: "unknown", country: parsed.country, state: parsed.state, city: parsed.city };
}

function publishedGithub(html: string) {
  const hits = [...html.matchAll(/https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9-]+)/gi)].map((match) => normalizeGithub(match[0]));
  return hits.find((item) => item && !/github\.com\/(?:jobicy|features|topics|orgs)$/i.test(item)) || "";
}

function publishedLinkedin(html: string) {
  const hits = [...html.matchAll(/https?:\/\/(?:[a-z]+\.)?linkedin\.com\/in\/([A-Za-z0-9_%-]+)/gi)].map((match) => normalizeLinkedin(match[0]));
  return hits.find(Boolean) || "";
}

function publishedPortfolio(html: string) {
  const labeled = html.match(/<a[^>]+(?:aria-label="Website"|class="jsp-social"[^>]*href="https?:\/\/(?!jobicy\.com\/out\/)[^"]+")[^>]*>/i);
  if (!labeled) return "";
  const href = labeled[0].match(/href="(https?:\/\/[^"]+)"/i)?.[1] || "";
  const url = normalizeUrl(href);
  if (!url) return "";
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    if (/(^|\.)jobicy\.com$|(^|\.)github\.com$|(^|\.)linkedin\.com$/i.test(host)) return "";
    return url;
  } catch {
    return "";
  }
}

export function parseTalentListing(html: string): JobicyListingCard[] {
  const cards: JobicyListingCard[] = [];
  const seen = new Set<string>();
  for (const match of String(html || "").matchAll(/<a class="jta-card" href="(https:\/\/jobicy\.com\/u\/id\d+)">([\s\S]*?)<\/a>/gi)) {
    const profileUrl = match[1];
    const id = profileUrl.match(/id(\d+)/i)?.[1] || "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const body = match[2];
    const skills = [...body.matchAll(/<div class="jta-tags">([\s\S]*?)<\/div>/gi)]
      .flatMap((block) => [...block[1].matchAll(/<span(?: class="jta-tag-more")?>([^<]+)<\/span>/gi)])
      .map((item) => textOf(item[1]))
      .filter((item) => item && !/^\+\d+$/.test(item));
    cards.push({
      jobicyId: id,
      profileUrl: jobicyProfileUrl(id),
      fullName: textOf(firstMatch(body, /<div class="jta-name-row">\s*<strong>([\s\S]*?)<\/strong>/i)),
      jobTitle: textOf(firstMatch(body, /<h3>([\s\S]*?)<\/h3>/i)),
      location: textOf(firstMatch(body, /<span class="jta-location">([\s\S]*?)<\/span>/i)),
      bio: textOf(firstMatch(body, /<p>([\s\S]*?)<\/p>/i)),
      skills: skills.join(", "),
      availability: textOf(firstMatch(body, /<span class="jta-status"[^>]*>([\s\S]*?)<\/span>/i)),
      experienceLevel: textOf(firstMatch(body, /<span class="jta-level">([\s\S]*?)<\/span>/i)),
    });
  }
  return cards;
}

export function parseJobicyProfile(html: string, fallbackUrl = ""): JobicyProfilePage | null {
  const source = String(html || "");
  if (!source || /just a moment|cf-challenge|attention required/i.test(source.slice(0, 2000))) return null;
  const canonical = firstMatch(source, /<link rel="canonical" href="(https:\/\/jobicy\.com\/u\/id\d+)"/i) || fallbackUrl;
  const id = (canonical.match(/id(\d+)/i) || fallbackUrl.match(/id(\d+)/i) || [])[1] || "";
  if (!id) return null;
  const facts = Object.fromEntries(
    [...source.matchAll(/<dl class="jsp-fact">\s*<dt>([\s\S]*?)<\/dt>\s*<dd>([\s\S]*?)<\/dd>\s*<\/dl>/gi)].map((match) => [textOf(match[1]).toLowerCase(), textOf(match[2])]),
  );
  const summaryBlock = firstMatch(source, /Professional summary[\s\S]*?<div class="jsp-rich">([\s\S]*?)<\/div>/i);
  const skills = [...source.matchAll(/<a class="jsp-tag"[^>]*>([\s\S]*?)<\/a>/gi)].map((match) => textOf(match[1])).filter(Boolean);
  const status = textOf(firstMatch(source, /<span class="jsp-head-status"[^>]*>([\s\S]*?)<\/span>/i));
  return {
    jobicyId: id,
    profileUrl: jobicyProfileUrl(id),
    fullName: textOf(firstMatch(source, /<span class="jsp-name">([\s\S]*?)<\/span>/i)),
    jobTitle: textOf(firstMatch(source, /<div class="jsp-identity">[\s\S]*?<h1[^>]*>([\s\S]*?)<\/h1>/i) || firstMatch(source, /<h1[^>]*>([\s\S]*?)<\/h1>/i)),
    location: facts.location || "",
    bio: textOf(summaryBlock),
    skills: skills.join(", "),
    availability: status.replace(/\s*·\s*Member since[\s\S]*$/i, "").trim(),
    experienceLevel: facts["experience level"] || "",
    memberSince: parseMemberSince(status),
    github: publishedGithub(source),
    linkedin: publishedLinkedin(source),
    portfolio: publishedPortfolio(source),
    workPreference: facts["work preference"] || "",
    salary: facts["desired salary"] || "",
  };
}
