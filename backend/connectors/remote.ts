import type { Connector, RawCandidate } from "./types.ts";

export const remoteConnector: Connector = {
  id: "remote",
  label: "RemoteDevelopers",
  enabledEnv: "ENABLE_REMOTEDEVELOPERS",
  async fetchCandidates(ctx) {
    const out: RawCandidate[] = [];
    const maxPages = ctx.maxPages ?? 10;
    for (const availability of ["actively_looking", "contract"]) {
      for (let page = 1; page <= maxPages; page++) {
        if (ctx.signal?.aborted) return out;
        const url =
          "https://remotedevelopers.com/api/v1/developers?country=" +
          encodeURIComponent(process.env.DEFAULT_COUNTRY || "United States") +
          "&availability=" +
          availability +
          "&verifiedOnly=true&pageSize=100&page=" +
          page;
        ctx.onProgress?.({ platform: "remote", phase: "running", page, message: availability + " page " + page, fetched: out.length, saved: 0, error: null });
        const data = await ctx.getJson(url);
        const items = data?.data?.items || data?.items || data?.developers || [];
        if (!Array.isArray(items) || !items.length) {
          if (page === 1) ctx.onProgress?.({ platform: "remote", phase: "running", message: "Empty result for " + availability, fetched: out.length, saved: 0, error: null, page });
          break;
        }
        for (const item of items) {
          const id = String(item.id || item.slug || item.username || "");
          if (!id) continue;
          const skills = Array.isArray(item.skills) ? item.skills.join(", ") : String(item.skills || "");
          const body = [item.bio, item.summary, item.about, skills, item.availability].filter(Boolean).join("\n");
          out.push({
            platform: "remote",
            externalId: id + ":" + availability,
            username: item.username || item.handle || null,
            fullName: item.name || item.fullName || null,
            title: item.title || item.role || null,
            headline: item.headline || item.title || null,
            body: body || String(item.name || id),
            locationRaw: [item.city, item.state, item.country].filter(Boolean).join(", ") || item.location || null,
            sourceUrl: item.url || item.profileUrl || "https://remotedevelopers.com/developers/" + id,
            postedAt: item.updatedAt || item.createdAt || null,
            email: item.email || item.contactEmail || null,
            github: item.github || item.githubUrl || null,
            gitlab: item.gitlab || null,
            linkedin: item.linkedin || item.linkedinUrl || null,
            portfolio: item.website || item.portfolio || null,
            resume: item.resume || null,
            roleClass: "candidate",
            skillsText: skills,
          });
        }
        const totalPages = data?.data?.totalPages || data?.totalPages;
        if (totalPages && page >= totalPages) break;
        if (!data?.data?.hasNextPage && items.length < 100) break;
      }
    }
    return out;
  },
};
