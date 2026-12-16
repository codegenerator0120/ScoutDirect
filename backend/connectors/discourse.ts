import { classifyRole, shouldKeepRole } from "../lib/classify.ts";
import { extractEmails } from "../lib/email.ts";
import { normalizeGithub, normalizeGitlab, normalizeLinkedin, normalizeUrl } from "../lib/normalize.ts";
import type { ConnectorContext, PlatformId, RawCandidate } from "./types.ts";

function stripHtml(html: string) {
  return String(html || "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+\n/g, "\n")
    .replace(/[ \t]+/g, " ")
    .trim();
}

export async function fetchDiscourseCategory(options: {
  platform: PlatformId;
  base: string;
  categoryPath: string;
  ctx: ConnectorContext;
  keepTitle?: (title: string) => boolean;
  candidateBiasTitle?: RegExp;
}): Promise<RawCandidate[]> {
  const { platform, base, categoryPath, ctx } = options;
  const maxPages = ctx.maxPages ?? 5;
  const out: RawCandidate[] = [];
  for (let page = 0; page < maxPages; page++) {
    if (ctx.signal?.aborted) break;
    ctx.onProgress?.({ platform, phase: "running", page: page + 1, message: "Loading page " + (page + 1), fetched: out.length, saved: 0, error: null });
    const url = base + categoryPath + (page ? "?page=" + page : "");
    let data: any;
    try {
      data = await ctx.getJson(url);
    } catch (error) {
      ctx.onProgress?.({ platform, phase: "error", message: (error as Error).message, error: (error as Error).message, fetched: out.length, saved: 0, page: page + 1 });
      throw error;
    }
    const topics = data?.topic_list?.topics || [];
    if (!topics.length) break;
    for (const topic of topics) {
      if (ctx.signal?.aborted) break;
      const title = String(topic.title || "");
      if (/about the .* category/i.test(title)) continue;
      if (options.keepTitle && !options.keepTitle(title)) continue;
      let topicJson: any;
      try {
        topicJson = await ctx.getJson(base + "/t/" + topic.id + ".json");
      } catch {
        continue;
      }
      const posts = topicJson?.post_stream?.posts || [];
      const titleRole = classifyRole("", title);
      for (const post of posts) {
        const body = stripHtml(post.cooked || "");
        if (body.length < 40) continue;
        // On employer-titled threads, ignore replies unless the reply itself is clearly a candidate.
        if (titleRole === "employer" && Number(post.post_number) !== 1) {
          const replyRole = classifyRole(body, "");
          if (!shouldKeepRole(replyRole, body, "")) continue;
        }
        let role = classifyRole(body, title);
        if (role === "uncertain" && options.candidateBiasTitle?.test(title) && shouldKeepRole("uncertain", body, title)) {
          role = "candidate";
        }
        if (!shouldKeepRole(role, body, title)) continue;

        const github = body.match(/github\.com\/[a-z0-9-]+/i)?.[0] || null;
        const gitlab = body.match(/gitlab\.com\/[a-z0-9_.-]+/i)?.[0] || null;
        const linkedin = body.match(/linkedin\.com\/in\/[\w%-]+/i)?.[0] || null;
        const email = extractEmails(body)[0] || null;
        const portfolio = body.match(/https?:\/\/[^\s]+/i)?.[0] || null;
        out.push({
          platform,
          externalId: String(post.id),
          username: post.username || null,
          fullName: post.name || null,
          title: title,
          headline: title,
          body,
          locationRaw: body.match(/location\s*[:|-]\s*([^\n]+)/i)?.[1] || null,
          sourceUrl: base + "/t/" + (topic.slug || topic.id) + "/" + topic.id + "/" + (post.post_number || 1),
          postedAt: post.created_at || topic.created_at || null,
          email,
          github: github ? normalizeGithub(github) : null,
          gitlab: gitlab ? normalizeGitlab(gitlab) : null,
          linkedin: linkedin ? normalizeLinkedin(linkedin) : null,
          portfolio: portfolio && !/github\.com|linkedin\.com|gitlab\.com/i.test(portfolio) ? normalizeUrl(portfolio) : null,
          resume: null,
          roleClass: role,
        });
      }
    }
    if (!data?.topic_list?.more_topics_url && topics.length < 20) break;
  }
  return out;
}
