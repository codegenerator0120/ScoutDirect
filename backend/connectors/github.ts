import { setTimeout as sleep } from "node:timers/promises";
import { withHeaders } from "../lib/http.ts";
import { normalizeGithub, normalizeLinkedin } from "../lib/normalize.ts";
import type { Connector, RawCandidate } from "./types.ts";

export const githubConnector: Connector = {
  id: "github",
  label: "GitHub",
  enabledEnv: "ENABLE_GITHUB",
  async fetchCandidates(ctx) {
    // GitHub is primarily verification; discovery search is limited and optional.
    const token = process.env.GITHUB_TOKEN || "";
    const get = token ? withHeaders({ Authorization: "Bearer " + token }) : ctx.getJson;
    const query = 'location:"United States" type:user';
    ctx.onProgress?.({ platform: "github", phase: "running", message: "Searching users", fetched: 0, saved: 0, page: 1, error: null });
    let data: any;
    try {
      data = await get("https://api.github.com/search/users?q=" + encodeURIComponent(query) + "&per_page=10");
    } catch (error) {
      ctx.onProgress?.({ platform: "github", phase: "error", message: (error as Error).message, error: (error as Error).message, fetched: 0, saved: 0, page: 1 });
      return [];
    }
    const items = data?.items || [];
    const out: RawCandidate[] = [];
    for (const item of items.slice(0, 10)) {
      if (ctx.signal?.aborted) break;
      await sleep(token ? 200 : 600);
      try {
        const user = await get("https://api.github.com/users/" + item.login);
        if (user.type !== "User") continue;
        let linkedin: string | null = null;
        try {
          const social = await get("https://api.github.com/users/" + item.login + "/social_accounts");
          linkedin = normalizeLinkedin((social || []).map((s: any) => s.url).find((u: string) => /linkedin\.com/i.test(u || "")) || "") || null;
        } catch {
          /* optional */
        }
        const repos = await get("https://api.github.com/users/" + item.login + "/repos?sort=pushed&per_page=5&type=owner");
        const languages = [...new Set((repos || []).map((r: any) => r.language).filter(Boolean))].join(", ");
        out.push({
          platform: "github",
          externalId: String(user.id),
          username: user.login,
          fullName: user.name || null,
          title: null,
          headline: user.bio || null,
          body: [user.bio, languages, user.company, user.blog].filter(Boolean).join("\n"),
          locationRaw: user.location || null,
          sourceUrl: user.html_url,
          postedAt: user.created_at || null,
          email: user.email || null,
          github: normalizeGithub(user.login),
          gitlab: null,
          linkedin,
          portfolio: user.blog || null,
          resume: null,
          roleClass: "uncertain",
          skillsText: languages,
          meta: {
            publicRepos: user.public_repos,
            createdAt: user.created_at,
            repos: (repos || []).filter((r: any) => !r.fork).slice(0, 3).map((r: any) => r.name + " (" + (r.language || "other") + ")"),
          },
        });
      } catch {
        continue;
      }
    }
    return out;
  },
};

export async function verifyGithubUser(username: string, getJson: (url: string) => Promise<any>) {
  const user = await getJson("https://api.github.com/users/" + encodeURIComponent(username));
  if (!user || user.type !== "User") throw Error("GitHub account not found");
  const repos = await getJson("https://api.github.com/users/" + encodeURIComponent(username) + "/repos?sort=pushed&per_page=30&type=owner");
  let social: any[] = [];
  try {
    social = await getJson("https://api.github.com/users/" + encodeURIComponent(username) + "/social_accounts");
  } catch {
    social = [];
  }
  const original = (repos || []).filter((r: any) => !r.fork && !r.archived);
  return {
    exists: true,
    login: user.login,
    name: user.name || null,
    location: user.location || null,
    bio: user.bio || null,
    company: user.company || null,
    blog: user.blog || null,
    createdAt: user.created_at || null,
    publicRepos: user.public_repos || 0,
    languages: [...new Set(original.map((r: any) => r.language).filter(Boolean))],
    recent: original.slice(0, 3).map((r: any) => ({ name: r.name, language: r.language, pushedAt: r.pushed_at })),
    linkedin: normalizeLinkedin((social || []).map((s: any) => s.url).find((u: string) => /linkedin\.com/i.test(u || "")) || "") || null,
  };
}
