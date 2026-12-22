const profilePath = /^\/u\/id(\d+)\/?$/i;
const listingPath = /^\/talent\/([a-z0-9-]+)(?:\/page\/(\d+))?\/?$/i;

export const jobicyOrigin = "https://jobicy.com";
export const defaultTalentSlug = "software-engineering";

export const jobicyHeaders = {
  accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
  "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};

export function jobicyProfileUrl(id: string | number) {
  const token = String(id || "").replace(/^id/i, "").trim();
  if (!/^\d+$/.test(token)) return "";
  return jobicyOrigin + "/u/id" + token;
}

export function jobicyTalentUrl(slug = defaultTalentSlug, page = 1) {
  const clean = String(slug || defaultTalentSlug).toLowerCase().replace(/[^a-z0-9-]/g, "") || defaultTalentSlug;
  if (page <= 1) return jobicyOrigin + "/talent/" + clean;
  return jobicyOrigin + "/talent/" + clean + "/page/" + page;
}

export function parseJobicyUrl(raw: string) {
  const text = String(raw || "").trim();
  if (!text) return null;
  try {
    const url = new URL(text.startsWith("http") ? text : jobicyOrigin + (text.startsWith("/") ? text : "/" + text));
    if (url.hostname.replace(/^www\./, "") !== "jobicy.com") return null;
    const profile = url.pathname.match(profilePath);
    if (profile) return { kind: "profile" as const, id: profile[1], url: jobicyProfileUrl(profile[1]) };
    const listing = url.pathname.match(listingPath);
    if (listing) {
      return {
        kind: "listing" as const,
        slug: listing[1].toLowerCase(),
        page: listing[2] ? Number(listing[2]) : 1,
        url: jobicyTalentUrl(listing[1], listing[2] ? Number(listing[2]) : 1),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function isJobicySearchUrl(raw: string) {
  try {
    const url = new URL(String(raw || "").trim());
    if (url.hostname.replace(/^www\./, "") !== "jobicy.com") return false;
    if (url.pathname.startsWith("/search")) return true;
    return [...url.searchParams.keys()].some((key) => ["q", "s", "p", "r"].includes(key.toLowerCase()));
  } catch {
    return false;
  }
}
