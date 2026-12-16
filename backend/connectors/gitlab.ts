import { withHeaders } from "../lib/http.ts";
import { normalizeGitlab } from "../lib/normalize.ts";
import type { Connector, RawCandidate } from "./types.ts";

export const gitlabConnector: Connector = {
  id: "gitlab",
  label: "GitLab",
  enabledEnv: "ENABLE_GITLAB",
  async fetchCandidates(ctx) {
    // GitLab search requires auth for many endpoints; treat as verification-first.
    const token = process.env.GITLAB_TOKEN || "";
    if (!token) {
      ctx.onProgress?.({ platform: "gitlab", phase: "done", message: "GITLAB_TOKEN not set; verification-only mode", fetched: 0, saved: 0, page: 1, error: null });
      return [];
    }
    const get = withHeaders({ "PRIVATE-TOKEN": token });
    ctx.onProgress?.({ platform: "gitlab", phase: "running", message: "Listing users", fetched: 0, saved: 0, page: 1, error: null });
    const users = await get("https://gitlab.com/api/v4/users?active=true&per_page=10");
    const out: RawCandidate[] = [];
    for (const user of users || []) {
      if (ctx.signal?.aborted) break;
      let projects: any[] = [];
      try {
        projects = await get("https://gitlab.com/api/v4/users/" + user.id + "/projects?per_page=5&order_by=last_activity_at");
      } catch {
        projects = [];
      }
      out.push({
        platform: "gitlab",
        externalId: String(user.id),
        username: user.username,
        fullName: user.name || null,
        title: null,
        headline: user.bio || null,
        body: [user.bio, user.website_url, ...(projects || []).map((p: any) => p.name)].filter(Boolean).join("\n"),
        locationRaw: user.location || null,
        sourceUrl: user.web_url || ("https://gitlab.com/" + user.username),
        postedAt: user.created_at || null,
        email: user.public_email || null,
        github: null,
        gitlab: normalizeGitlab(user.username),
        linkedin: null,
        portfolio: user.website_url || null,
        resume: null,
        roleClass: "uncertain",
      });
    }
    return out;
  },
};

export async function verifyGitlabUser(username: string, getJson: (url: string, options?: RequestInit) => Promise<any>) {
  const token = process.env.GITLAB_TOKEN || "";
  const headers = token ? { "PRIVATE-TOKEN": token } : {};
  const users = await getJson("https://gitlab.com/api/v4/users?username=" + encodeURIComponent(username), { headers });
  const user = Array.isArray(users) ? users[0] : null;
  if (!user) throw Error("GitLab account not found");
  let projects: any[] = [];
  try {
    projects = await getJson("https://gitlab.com/api/v4/users/" + user.id + "/projects?per_page=10&order_by=last_activity_at", { headers });
  } catch {
    projects = [];
  }
  return {
    exists: true,
    username: user.username,
    name: user.name || null,
    location: user.location || null,
    bio: user.bio || null,
    website: user.website_url || null,
    createdAt: user.created_at || null,
    projects: (projects || []).slice(0, 5).map((p: any) => ({ name: p.name, lastActivity: p.last_activity_at })),
  };
}
