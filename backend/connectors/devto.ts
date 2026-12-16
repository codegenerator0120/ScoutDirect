import { classifyRole } from "../lib/classify.ts";
import { extractEmails } from "../lib/email.ts";
import { normalizeGithub, normalizeLinkedin, normalizeUrl } from "../lib/normalize.ts";
import type { Connector, RawCandidate } from "./types.ts";

export const devtoConnector: Connector = {
  id: "devto",
  label: "DEV Community",
  enabledEnv: "ENABLE_DEVTO",
  async fetchCandidates(ctx) {
    ctx.onProgress?.({ platform: "devto", phase: "running", message: "Loading forhire listings", fetched: 0, saved: 0, page: 1, error: null });
    const listings = await ctx.getJson("https://dev.to/api/listings?category=forhire");
    if (!Array.isArray(listings) || !listings.length) {
      ctx.onProgress?.({ platform: "devto", phase: "done", message: "No forhire listings (optional source)", fetched: 0, saved: 0, page: 1, error: null });
      return [];
    }
    const out: RawCandidate[] = [];
    for (const listing of listings) {
      if (ctx.signal?.aborted) break;
      const body = String(listing.body_markdown || listing.processed_html || listing.title || "");
      const username = listing.user?.username || null;
      let articlesNote = "";
      if (username) {
        try {
          const articles = await ctx.getJson("https://dev.to/api/articles?username=" + encodeURIComponent(username) + "&per_page=3");
          if (Array.isArray(articles) && articles.length) {
            articlesNote = "\nArticles: " + articles.map((a: any) => a.title).filter(Boolean).join("; ");
          }
        } catch {
          /* optional enrichment */
        }
      }
      const role = classifyRole(body, listing.title || "forhire");
      out.push({
        platform: "devto",
        externalId: String(listing.id),
        username,
        fullName: listing.user?.name || null,
        title: listing.title || null,
        headline: listing.title || null,
        body: body + articlesNote,
        locationRaw: listing.location || null,
        sourceUrl: listing.url || ("https://dev.to/listings/" + listing.id),
        postedAt: listing.created_at || null,
        email: extractEmails(body)[0] || null,
        github: normalizeGithub(body.match(/github\.com\/[a-z0-9-]+/i)?.[0] || "") || null,
        gitlab: null,
        linkedin: normalizeLinkedin(body.match(/linkedin\.com\/in\/[\w%-]+/i)?.[0] || "") || null,
        portfolio: normalizeUrl(listing.user?.website_url || "") || null,
        resume: null,
        roleClass: role === "uncertain" ? "candidate" : role,
      });
    }
    return out;
  },
};
