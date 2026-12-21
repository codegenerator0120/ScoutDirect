import type { DatabaseSync } from "node:sqlite";
import { verifyGithubUser } from "../connectors/github.ts";
import { requestJson, requestText } from "../lib/http.ts";
import { githubUsername, normalizeGithub, normalizeLinkedin, normalizeUrl } from "../lib/normalize.ts";
import { verifyIdentity } from "./identity.ts";
import { verifySubstackLocation } from "./location.ts";
import { substackLog } from "./log.ts";
import { assertRobotsAllowed } from "./robots.ts";
import { getSubstackProfile } from "./store.ts";
import { extractPublicLinks } from "./urls.ts";

function now() {
  return new Date().toISOString();
}

export async function verifySubstackProfile(
  db: DatabaseSync,
  profileId: number,
  options: { getText?: (url: string) => Promise<string>; getJson?: (url: string) => Promise<any>; checkRobots?: boolean } = {},
) {
  const detail = getSubstackProfile(db, profileId);
  if (!detail) throw Error("Substack profile not found");
  const profile = detail.profile as any;
  const getText = options.getText || ((url: string) => requestText(url));
  const getJson = options.getJson || requestJson;
  const checkRobots = options.checkRobots !== false;

  let githubName: string | null = null;
  let githubBio: string | null = null;
  let githubLocation: string | null = null;
  let websiteText: string | null = null;
  const githubUrl = profile.github_url || extractPublicLinks(String(profile.bio || "")).github;
  const websiteUrl = profile.portfolio_url || extractPublicLinks(String(profile.bio || "")).website;
  const linkedinUrl = profile.linkedin_url || extractPublicLinks(String(profile.bio || "")).linkedin;

  if (githubUrl) {
    const user = githubUsername(githubUrl);
    if (user) {
      try {
        const headers = process.env.GITHUB_TOKEN ? { Authorization: "Bearer " + process.env.GITHUB_TOKEN } : {};
        const gh = await verifyGithubUser(user, (url) => getJson(url, { headers } as any));
        githubName = gh.name;
        githubBio = [gh.bio, gh.company, ...(gh.languages || [])].filter(Boolean).join(" ");
        githubLocation = gh.location;
        if (gh.linkedin && profile.person_id && !profile.linkedin_url) {
          db.prepare("UPDATE people SET linkedin_url = ? WHERE id = ?").run(normalizeLinkedin(gh.linkedin), profile.person_id);
        }
      } catch (error) {
        substackLog("github_verify_error", { profileId, error: (error as Error).message });
      }
    }
  }

  if (websiteUrl) {
    try {
      if (checkRobots) await assertRobotsAllowed(websiteUrl, getText);
      websiteText = (await getText(websiteUrl)).replace(/<[^>]+>/g, " ").slice(0, 4000);
    } catch (error) {
      substackLog("website_verify_error", { profileId, error: (error as Error).message });
    }
  }

  const identity = verifyIdentity({
    fullName: profile.full_name,
    username: profile.username,
    bio: [profile.bio, profile.publication_description, websiteText].filter(Boolean).join("\n"),
    skills: String(profile.skills || "").split(",").map((item) => item.trim()).filter(Boolean),
    githubUrl: githubUrl ? normalizeGithub(githubUrl) : null,
    linkedinUrl: linkedinUrl ? normalizeLinkedin(linkedinUrl) : null,
    websiteUrl: websiteUrl ? normalizeUrl(websiteUrl) : null,
    githubName,
    githubBio,
    websiteText,
  });

  const locationEvidence = [profile.location_evidence, profile.bio, githubLocation, websiteText].filter(Boolean).join("\n");
  const location = verifySubstackLocation(locationEvidence);

  db.prepare(
    `UPDATE substack_profiles SET
      identity_status = ?, identity_evidence = ?,
      location_status = ?, location_evidence = ?, country = ?, state = ?, city = ?,
      last_checked_at = ?
     WHERE id = ?`,
  ).run(
    identity.status,
    identity.evidence,
    location.status,
    location.evidence || profile.location_evidence,
    location.country,
    location.state,
    location.city,
    now(),
    profileId,
  );

  db.prepare("INSERT INTO substack_evidence (profile_id, kind, source_url, excerpt, collected_at) VALUES (?, ?, ?, ?, ?)").run(
    profileId,
    "identity",
    profile.profile_url || profile.publication_url || "",
    identity.evidence,
    now(),
  );

  if (profile.person_id) {
    db.prepare(
      `INSERT INTO verification_results (person_id, check_name, status, evidence, checked_at)
       VALUES (?, 'substack_identity', ?, ?, ?)
       ON CONFLICT(person_id, check_name) DO UPDATE SET status = excluded.status, evidence = excluded.evidence, checked_at = excluded.checked_at`,
    ).run(profile.person_id, identity.status, identity.evidence, now());
  }

  return getSubstackProfile(db, profileId);
}
