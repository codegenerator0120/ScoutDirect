import { classifyRole } from "../lib/classify.ts";
import { extractEmails } from "../lib/email.ts";
import { normalizeGithub, normalizeLinkedin } from "../lib/normalize.ts";
import { periodKey } from "../scout.ts";
import type { Connector, RawCandidate } from "./types.ts";

const hn = "https://hn.algolia.com/api/v1/";

function strip(html: string) {
  return String(html || "")
    .replace(/<p>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export const hackernewsConnector: Connector = {
  id: "hackernews",
  label: "Hacker News",
  enabledEnv: "ENABLE_HACKERNEWS",
  async fetchCandidates(ctx) {
    const months = ctx.months ?? Number(process.env.FETCH_MONTHS || process.env.MONTHS || 12);
    const out: RawCandidate[] = [];
    const queries = [
      { q: "Who wants to be hired?", tag: "story" },
      { q: "Freelancer? Seeking freelancer?", tag: "story" },
      { q: "Seeking Work", tag: "story" },
    ];

    // Monthly who-wants-to-be-hired threads via whoishiring
    const now = new Date();
    for (let i = 0; i < months; i++) {
      if (ctx.signal?.aborted) break;
      const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
      const year = date.getUTCFullYear();
      const month = date.getUTCMonth() + 1;
      const period = periodKey(year, month);
      ctx.onProgress?.({ platform: "hackernews", phase: "running", message: "HN " + period.label, fetched: out.length, saved: 0, page: i + 1, error: null });
      const start = Math.floor(Date.UTC(year, month - 1, 1) / 1000);
      const end = Math.floor(Date.UTC(year, month, 1) / 1000);
      const list = await ctx.getJson(
        hn +
          "search_by_date?tags=story,author_whoishiring&hitsPerPage=20&numericFilters=" +
          encodeURIComponent("created_at_i>" + start + ",created_at_i<" + end),
      );
      const hits = (list.hits || []).filter((h: any) => /who wants to be hired|seeking work|freelancer\?/i.test(h.title || ""));
      for (const hit of hits) {
        const thread = await ctx.getJson(hn + "items/" + hit.objectID);
        for (const c of thread.children || []) {
          if (!c?.author || !c?.text) continue;
          const body = strip(c.text);
          const role = classifyRole(body, hit.title || "");
          if (role === "employer" || role === "agency" || role === "recruiter") continue;
          out.push({
            platform: "hackernews",
            externalId: String(c.id),
            username: c.author,
            fullName: null,
            title: hit.title || null,
            headline: null,
            body,
            locationRaw: body.match(/location\s*[:|-]\s*([^\n]+)/i)?.[1] || null,
            sourceUrl: "https://news.ycombinator.com/item?id=" + c.id,
            postedAt: c.created_at || null,
            email: extractEmails(body)[0] || null,
            github: normalizeGithub(body.match(/github\.com\/[a-z0-9-]+/i)?.[0] || "") || null,
            gitlab: null,
            linkedin: normalizeLinkedin(body.match(/linkedin\.com\/in\/[\w%-]+/i)?.[0] || "") || null,
            portfolio: null,
            resume: null,
            roleClass: role === "uncertain" ? "candidate" : role,
          });
        }
      }
    }

    // Broader keyword search for Seeking Work / freelancer threads
    for (const query of queries) {
      if (ctx.signal?.aborted) break;
      const list = await ctx.getJson(hn + "search_by_date?query=" + encodeURIComponent(query.q) + "&tags=" + query.tag + "&hitsPerPage=10");
      for (const hit of list.hits || []) {
        if (!/who wants to be hired|seeking work|freelancer/i.test(hit.title || "")) continue;
        if (out.some((row) => row.sourceUrl.includes("id=" + hit.objectID))) continue;
        try {
          const thread = await ctx.getJson(hn + "items/" + hit.objectID);
          for (const c of thread.children || []) {
            if (!c?.author || !c?.text) continue;
            if (out.some((row) => row.externalId === String(c.id))) continue;
            const body = strip(c.text);
            out.push({
              platform: "hackernews",
              externalId: String(c.id),
              username: c.author,
              fullName: null,
              title: hit.title || null,
              headline: null,
              body,
              locationRaw: body.match(/location\s*[:|-]\s*([^\n]+)/i)?.[1] || null,
              sourceUrl: "https://news.ycombinator.com/item?id=" + c.id,
              postedAt: c.created_at || null,
              email: extractEmails(body)[0] || null,
              github: normalizeGithub(body.match(/github\.com\/[a-z0-9-]+/i)?.[0] || "") || null,
              gitlab: null,
              linkedin: normalizeLinkedin(body.match(/linkedin\.com\/in\/[\w%-]+/i)?.[0] || "") || null,
              portfolio: null,
              resume: null,
              roleClass: "candidate",
            });
          }
        } catch {
          continue;
        }
      }
    }

    return out;
  },
};
