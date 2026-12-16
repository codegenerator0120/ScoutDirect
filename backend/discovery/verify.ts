import type { DatabaseSync } from "node:sqlite";
import { verifyGithubUser } from "../connectors/github.ts";
import { verifyGitlabUser } from "../connectors/gitlab.ts";
import { requestJson } from "../lib/http.ts";
import { githubUsername, gitlabUsername } from "../lib/normalize.ts";
import { getPerson } from "./store.ts";

function now() {
  return new Date().toISOString();
}

function saveCheck(db: DatabaseSync, personId: number, checkName: string, status: string, evidence: string) {
  db.prepare(
    `INSERT INTO verification_results (person_id, check_name, status, evidence, checked_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(person_id, check_name) DO UPDATE SET status = excluded.status, evidence = excluded.evidence, checked_at = excluded.checked_at`,
  ).run(personId, checkName, status, evidence, now());
}

export async function verifyPerson(db: DatabaseSync, personId: number) {
  const detail = getPerson(db, personId);
  if (!detail) throw Error("Candidate not found");
  const person = detail.person as any;
  const contacts = detail.contacts as any[];
  const profiles = detail.profiles as any[];

  const checks: Array<{ name: string; status: string; evidence: string }> = [];

  const ghUser = githubUsername(person.github_url || "");
  if (ghUser) {
    try {
      const headers = process.env.GITHUB_TOKEN ? { Authorization: "Bearer " + process.env.GITHUB_TOKEN } : {};
      const gh = await verifyGithubUser(ghUser, (url) => requestJson(url, { headers }));
      checks.push({ name: "github_account", status: "corroborated", evidence: "Account " + gh.login + " · " + gh.publicRepos + " public repos" });
      checks.push({
        name: "original_repositories",
        status: gh.recent.length ? "corroborated" : "self_reported",
        evidence: gh.recent.length ? gh.recent.map((r) => r.name + " (" + (r.language || "other") + ")").join(", ") : "No original active repos in sample",
      });
      checks.push({
        name: "recent_activity",
        status: gh.recent[0]?.pushedAt ? "corroborated" : "unchecked",
        evidence: gh.recent[0]?.pushedAt ? "Last push " + String(gh.recent[0].pushedAt).slice(0, 10) : "No recent push observed",
      });
      db.prepare("UPDATE people SET public_repo_count = ?, github_created_at = ?, last_tech_activity = ?, last_updated_at = ? WHERE id = ?").run(
        gh.publicRepos,
        gh.createdAt,
        gh.recent[0]?.pushedAt || null,
        now(),
        personId,
      );
      if (gh.linkedin && !person.linkedin_url) {
        db.prepare("UPDATE people SET linkedin_url = ? WHERE id = ?").run(gh.linkedin, personId);
      }
      if (gh.linkedin && person.linkedin_url && gh.linkedin !== person.linkedin_url) {
        checks.push({ name: "linkedin_consistency", status: "conflicting", evidence: "HN/profile " + person.linkedin_url + " vs GitHub " + gh.linkedin });
      } else if (gh.linkedin || person.linkedin_url) {
        checks.push({ name: "linkedin_consistency", status: gh.linkedin && person.linkedin_url ? "corroborated" : "self_reported", evidence: gh.linkedin || person.linkedin_url || "" });
      }
    } catch (error) {
      checks.push({ name: "github_account", status: "requires_manual_review", evidence: (error as Error).message });
    }
  } else {
    checks.push({ name: "github_account", status: "unchecked", evidence: "No GitHub URL" });
  }

  const glUser = gitlabUsername(person.gitlab_url || "");
  if (glUser) {
    try {
      const gl = await verifyGitlabUser(glUser, requestJson);
      checks.push({ name: "gitlab_account", status: "corroborated", evidence: "Account " + gl.username + (gl.projects[0] ? " · recent " + gl.projects[0].name : "") });
    } catch (error) {
      checks.push({ name: "gitlab_account", status: "requires_manual_review", evidence: (error as Error).message });
    }
  } else {
    checks.push({ name: "gitlab_account", status: "unchecked", evidence: "No GitLab URL" });
  }

  checks.push({
    name: "linkedin_url",
    status: person.linkedin_url ? "self_reported" : "unchecked",
    evidence: person.linkedin_url || "No LinkedIn URL (manual verification may be required)",
  });
  checks.push({
    name: "portfolio",
    status: person.portfolio_url ? "self_reported" : "unchecked",
    evidence: person.portfolio_url || "No portfolio URL",
  });
  checks.push({
    name: "us_location",
    status: person.location_class === "explicit_us" ? "corroborated" : person.location_class === "probable_us" ? "partially_corroborated" : person.location_class === "conflicting" ? "conflicting" : "unchecked",
    evidence: [person.city, person.state, person.country, person.location_class].filter(Boolean).join(" · ") || "Unknown",
  });
  checks.push({
    name: "work_availability",
    status: person.freelance || person.contract || person.full_time || person.part_time ? "self_reported" : "unchecked",
    evidence: [
      person.freelance ? "freelance" : "",
      person.contract ? "contract" : "",
      person.full_time ? "full-time" : "",
      person.part_time ? "part-time" : "",
      person.remote ? "remote" : "",
    ]
      .filter(Boolean)
      .join(", ") || "Not stated",
  });
  checks.push({
    name: "contact_channel",
    status: contacts.length ? "self_reported" : "unchecked",
    evidence: contacts.map((c) => c.email).join(", ") || "No published work email",
  });
  checks.push({
    name: "profile_links",
    status: profiles.length >= 2 ? "partially_corroborated" : profiles.length ? "self_reported" : "unchecked",
    evidence: profiles.map((p) => p.kind + ": " + p.url).join("; ") || "None",
  });

  for (const check of checks) saveCheck(db, personId, check.name, check.status, check.evidence);

  const statuses = checks.map((c) => c.status);
  let summary = "unchecked";
  if (statuses.includes("conflicting")) summary = "conflicting";
  else if (statuses.includes("requires_manual_review")) summary = "requires_manual_review";
  else if (statuses.filter((s) => s === "corroborated").length >= 3) summary = "corroborated";
  else if (statuses.some((s) => s === "corroborated" || s === "partially_corroborated")) summary = "partially_corroborated";
  else if (statuses.some((s) => s === "self_reported")) summary = "self_reported";

  db.prepare("UPDATE people SET verification_status = ?, last_updated_at = ? WHERE id = ?").run(summary, now(), personId);
  return getPerson(db, personId);
}
