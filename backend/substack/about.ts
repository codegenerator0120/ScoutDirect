import { extractPublicLinks } from "./urls.ts";

export type AboutPerson = {
  name: string | null;
  bio: string | null;
  handle: string | null;
};

export type AboutPage = {
  name: string | null;
  bio: string | null;
  handle: string | null;
  text: string;
  links: { github: string | null; linkedin: string | null; website: string | null };
};

function decodeEntities(value: string) {
  return String(value || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
}

function htmlToText(html: string) {
  return decodeEntities(
    String(html || "")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/p>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
}

function extractJsonArray(html: string, key: string) {
  const marker = '"' + key + '":';
  const start = html.indexOf(marker);
  if (start < 0) return null;
  const from = html.indexOf("[", start + marker.length);
  if (from < 0) return null;
  let depth = 0;
  let inString = false;
  let escape = false;
  for (let i = from; i < html.length; i++) {
    const ch = html[i];
    if (inString) {
      if (escape) escape = false;
      else if (ch === "\\") escape = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "[") depth += 1;
    else if (ch === "]") {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(from, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function looksLikePersonName(name: string, handle: string | null) {
  const value = String(name || "").trim();
  if (!value) return false;
  if (handle && value.toLowerCase() === handle.toLowerCase()) return false;
  if (/^https?:/i.test(value)) return false;
  return /\s/.test(value) || /^[A-Z][A-Za-z.'-]+$/.test(value);
}

function nameFromAboutText(text: string) {
  const match = String(text || "").match(/\b(?:I['’]m|I am|My name is)\s+([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){0,3})\b/);
  return match ? match[1] : null;
}

export function parseAboutPage(html: string): AboutPage {
  const raw = String(html || "");
  const people = extractJsonArray(raw, "people");
  const person = Array.isArray(people) ? (people[0] as Record<string, unknown> | undefined) : undefined;
  const handle = person && typeof person.handle === "string" ? person.handle.toLowerCase() : null;
  const jsonName = person && typeof person.name === "string" ? person.name.trim() : "";
  const jsonBio = person && typeof person.bio === "string" ? person.bio.replace(/\s+/g, " ").trim() : "";
  const text = htmlToText(raw);
  const aboutStart = text.search(/\bAbout\b/i);
  const aboutText = (aboutStart >= 0 ? text.slice(aboutStart) : text).slice(0, 4000);
  const name = looksLikePersonName(jsonName, handle) ? jsonName : nameFromAboutText(aboutText) || (jsonName || null);
  const bio = [aboutText, jsonBio].filter(Boolean).join("\n").slice(0, 4000) || null;
  const links = extractPublicLinks(raw + "\n" + aboutText + "\n" + jsonBio);
  return { name: name || null, bio, handle, text: aboutText, links };
}
