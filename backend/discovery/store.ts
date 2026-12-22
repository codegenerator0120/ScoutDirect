import type { DatabaseSync } from "node:sqlite";
import { availabilityFlags, classifyRole, shouldKeepRole } from "../lib/classify.ts";
import { emailKind, extractEmails, normalizeEmail } from "../lib/email.ts";
import { classifyLocation } from "../lib/location.ts";
import { githubUsername, gitlabUsername, normalizeGithub, normalizeGitlab, normalizeLinkedin, normalizeUrl } from "../lib/normalize.ts";
import { isIgnoredWebsite } from "../substack/urls.ts";
import { classifyTechnologies } from "../lib/tech.ts";
import type { RawCandidate } from "../connectors/types.ts";

function now() {
  return new Date().toISOString();
}

function text(value: unknown) {
  return value == null ? "" : String(value);
}

function findPersonId(db: DatabaseSync, raw: RawCandidate, emails: string[]) {
  const source = db.prepare("SELECT person_id AS id FROM person_sources WHERE platform = ? AND external_id = ?").get(raw.platform, raw.externalId) as { id: number } | undefined;
  if (source) return source.id;

  for (const email of emails) {
    const row = db.prepare("SELECT person_id AS id FROM person_contacts WHERE email = ? LIMIT 1").get(email) as { id: number } | undefined;
    if (row) return row.id;
  }

  const gh = normalizeGithub(raw.github || "");
  if (gh) {
    const rows = db.prepare("SELECT id, github_url FROM people WHERE github_url IS NOT NULL AND github_url != ''").all() as Array<{ id: number; github_url: string }>;
    const row = rows.find((item) => normalizeGithub(item.github_url) === gh);
    if (row) return row.id;
  }

  const gl = normalizeGitlab(raw.gitlab || "");
  if (gl) {
    const row = db.prepare("SELECT id FROM people WHERE gitlab_url = ? LIMIT 1").get(gl) as { id: number } | undefined;
    if (row) return row.id;
  }

  const li = normalizeLinkedin(raw.linkedin || "");
  if (li) {
    const row = db.prepare("SELECT id FROM people WHERE linkedin_url = ? LIMIT 1").get(li) as { id: number } | undefined;
    if (row) return row.id;
  }

  const portfolio = normalizeUrl(raw.portfolio || "");
  if (raw.platform !== "substack" && portfolio && !isIgnoredWebsite(portfolio)) {
    const row = db.prepare("SELECT id FROM people WHERE portfolio_url = ? LIMIT 1").get(portfolio) as { id: number } | undefined;
    if (row) return row.id;
  }

  if (raw.platform === "substack") {
    const profile = db.prepare("SELECT person_id AS id FROM person_profiles WHERE kind = 'substack' AND url = ? LIMIT 1").get(raw.sourceUrl) as { id: number } | undefined;
    if (profile) return profile.id;
    if (raw.username) {
      const byUser = db.prepare("SELECT person_id AS id FROM substack_profiles WHERE username = ? AND person_id IS NOT NULL LIMIT 1").get(raw.username) as { id: number } | undefined;
      if (byUser) return byUser.id;
    }
  }

  return null;
}

export function upsertRawCandidate(db: DatabaseSync, raw: RawCandidate) {
  const body = text(raw.body);
  const role = raw.roleClass || classifyRole(body, raw.title || "");
  if (raw.platform !== "substack" && !shouldKeepRole(role, body, raw.title || "")) {
    return { personId: null, skipped: true as const, reason: role };
  }

  const emails = [...new Set([normalizeEmail(raw.email || ""), ...extractEmails(body)].filter(Boolean))];
  const location = classifyLocation(raw.locationRaw || body.slice(0, 400));
  const flags = availabilityFlags(body + " " + text(raw.headline) + " " + text(raw.title));
  const skills = classifyTechnologies(body + "\n" + text(raw.skillsText) + "\n" + text(raw.headline));
  const github =
    normalizeGithub(raw.github || "") ||
    (raw.platform === "substack" ? "" : normalizeGithub([...body.matchAll(/github\.com\/([a-z0-9-]+)/gi)].map((m) => m[0])[0] || ""));
  const gitlab = normalizeGitlab(raw.gitlab || "") || normalizeGitlab([...body.matchAll(/gitlab\.com\/([a-z0-9-]+)/gi)].map((m) => m[0])[0] || "");
  const linkedin =
    normalizeLinkedin(raw.linkedin || "") ||
    (raw.platform === "substack" ? "" : normalizeLinkedin([...body.matchAll(/linkedin\.com\/in\/([\w%-]+)/gi)].map((m) => m[0])[0] || ""));
  const portfolioRaw = normalizeUrl(raw.portfolio || "");
  const portfolio = portfolioRaw && !isIgnoredWebsite(portfolioRaw) ? portfolioRaw : "";
  const resume = normalizeUrl(raw.resume || "");
  const at = now();

  let personId = findPersonId(db, raw, emails);
  db.exec("BEGIN");
  try {
    if (!personId) {
      const result = db.prepare(
        `INSERT INTO people (
          full_name, username, country, state, city, timezone, location_class, job_title, headline,
          primary_stack, freelance, contract, full_time, part_time, remote,
          github_url, gitlab_url, linkedin_url, portfolio_url, resume_url,
          first_discovered_at, last_updated_at, verification_status, contact_status, review_notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unchecked', 'none', '')`,
      ).run(
        raw.fullName,
        raw.username,
        location.country,
        location.state,
        location.city,
        location.timezone,
        location.classification,
        raw.title,
        raw.headline,
        skills.slice(0, 8).map((s) => s.name).join(", ") || null,
        flags.freelance ? 1 : 0,
        flags.contract ? 1 : 0,
        flags.fullTime ? 1 : 0,
        flags.partTime ? 1 : 0,
        flags.remote ? 1 : 0,
        github || null,
        gitlab || null,
        linkedin || null,
        portfolio || null,
        resume || null,
        at,
        at,
      );
      personId = Number(result.lastInsertRowid);
    } else {
      db.prepare(
        `UPDATE people SET
          full_name = COALESCE(?, full_name),
          username = COALESCE(?, username),
          country = COALESCE(?, country),
          state = COALESCE(?, state),
          city = COALESCE(?, city),
          timezone = COALESCE(?, timezone),
          location_class = CASE WHEN location_class IN ('unknown','probable_us') THEN ? ELSE location_class END,
          job_title = COALESCE(?, job_title),
          headline = COALESCE(?, headline),
          primary_stack = COALESCE(?, primary_stack),
          freelance = MAX(freelance, ?),
          contract = MAX(contract, ?),
          full_time = MAX(full_time, ?),
          part_time = MAX(part_time, ?),
          remote = MAX(remote, ?),
          github_url = COALESCE(?, github_url),
          gitlab_url = COALESCE(?, gitlab_url),
          linkedin_url = COALESCE(?, linkedin_url),
          portfolio_url = COALESCE(?, portfolio_url),
          resume_url = COALESCE(?, resume_url),
          last_updated_at = ?
        WHERE id = ?`,
      ).run(
        raw.fullName,
        raw.username,
        location.country,
        location.state,
        location.city,
        location.timezone,
        location.classification,
        raw.title,
        raw.headline,
        skills.slice(0, 8).map((s) => s.name).join(", ") || null,
        flags.freelance ? 1 : 0,
        flags.contract ? 1 : 0,
        flags.fullTime ? 1 : 0,
        flags.partTime ? 1 : 0,
        flags.remote ? 1 : 0,
        github || null,
        gitlab || null,
        linkedin || null,
        portfolio || null,
        resume || null,
        at,
        personId,
      );
    }

    db.prepare(
      `INSERT INTO person_sources (person_id, platform, external_id, source_url, body, role_class, posted_at, discovered_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(platform, external_id) DO UPDATE SET
         body = excluded.body,
         source_url = excluded.source_url,
         role_class = excluded.role_class,
         posted_at = COALESCE(excluded.posted_at, person_sources.posted_at)`,
    ).run(personId, raw.platform, raw.externalId, raw.sourceUrl, body, role, raw.postedAt, at);

    for (const email of emails) {
      db.prepare(
        `INSERT INTO person_contacts (person_id, email, kind, source_url, ownership)
         VALUES (?, ?, ?, ?, 'explicit')
         ON CONFLICT(person_id, email) DO NOTHING`,
      ).run(personId, email, emailKind(email), raw.sourceUrl);
    }

    for (const skill of skills) {
      db.prepare(
        `INSERT INTO person_skills (person_id, skill, category) VALUES (?, ?, ?)
         ON CONFLICT(person_id, skill) DO NOTHING`,
      ).run(personId, skill.name, skill.category);
    }

    for (const [kind, url] of [
      ["github", github],
      ["gitlab", gitlab],
      ["linkedin", linkedin],
      ["portfolio", portfolio],
      ["resume", resume],
    ] as const) {
      if (!url) continue;
      db.prepare(
        `INSERT INTO person_profiles (person_id, kind, url) VALUES (?, ?, ?)
         ON CONFLICT(person_id, kind, url) DO NOTHING`,
      ).run(personId, kind, url);
    }

    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  return { personId, skipped: false as const, githubUser: githubUsername(github), gitlabUser: gitlabUsername(gitlab) };
}

export type PeopleQuery = {
  platform?: string;
  country?: string;
  state?: string;
  city?: string;
  tech?: string;
  title?: string;
  experience?: string;
  availability?: string;
  freelance?: string;
  contract?: string;
  email?: string;
  github?: string;
  gitlab?: string;
  linkedin?: string;
  portfolio?: string;
  verification?: string;
  contact?: string;
  q?: string;
  year?: string;
  month?: string;
  page?: number;
  pageSize?: number;
};

export function listPeople(db: DatabaseSync, query: PeopleQuery = {}) {
  const where: string[] = ["1=1"];
  const params: Array<string | number> = [];
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(200, Math.max(1, Number(query.pageSize) || 50));

  if (query.platform) {
    where.push("EXISTS (SELECT 1 FROM person_sources s WHERE s.person_id = people.id AND s.platform = ?)");
    params.push(query.platform);
  }
  if (query.country) {
    where.push("people.country = ?");
    params.push(query.country);
  }
  if (query.state) {
    where.push("people.state = ?");
    params.push(query.state);
  }
  if (query.city) {
    where.push("people.city LIKE ?");
    params.push("%" + query.city + "%");
  }
  if (query.tech) {
    where.push("EXISTS (SELECT 1 FROM person_skills sk WHERE sk.person_id = people.id AND sk.skill = ?)");
    params.push(query.tech);
  }
  if (query.title) {
    where.push("(people.job_title LIKE ? OR people.headline LIKE ?)");
    params.push("%" + query.title + "%", "%" + query.title + "%");
  }
  if (query.experience) {
    where.push("people.experience_level = ?");
    params.push(query.experience);
  }
  if (query.freelance === "1") where.push("people.freelance = 1");
  if (query.contract === "1") where.push("people.contract = 1");
  if (query.availability === "remote") where.push("people.remote = 1");
  if (query.email === "1") where.push("EXISTS (SELECT 1 FROM person_contacts c WHERE c.person_id = people.id)");
  if (query.github === "1") where.push("people.github_url IS NOT NULL AND people.github_url != ''");
  if (query.gitlab === "1") where.push("people.gitlab_url IS NOT NULL AND people.gitlab_url != ''");
  if (query.linkedin === "1") where.push("people.linkedin_url IS NOT NULL AND people.linkedin_url != ''");
  if (query.portfolio === "1") where.push("people.portfolio_url IS NOT NULL AND people.portfolio_url != ''");
  if (query.verification) {
    where.push("people.verification_status = ?");
    params.push(query.verification);
  }
  if (query.contact) {
    where.push("people.contact_status = ?");
    params.push(query.contact);
  }
  if (query.year) {
    where.push("EXISTS (SELECT 1 FROM person_sources s WHERE s.person_id = people.id AND substr(COALESCE(s.posted_at, s.discovered_at),1,4) = ?)");
    params.push(query.year);
  }
  if (query.month) {
    where.push("EXISTS (SELECT 1 FROM person_sources s WHERE s.person_id = people.id AND substr(COALESCE(s.posted_at, s.discovered_at),6,2) = ?)");
    params.push(query.month.padStart(2, "0"));
  }
  if (query.q) {
    where.push("(people.full_name LIKE ? OR people.username LIKE ? OR people.primary_stack LIKE ? OR people.headline LIKE ? OR people.review_notes LIKE ?)");
    const like = "%" + query.q + "%";
    params.push(like, like, like, like, like);
  }

  const whereSql = where.join(" AND ");
  const total = Number((db.prepare("SELECT COUNT(*) AS n FROM people WHERE " + whereSql).get(...params) as { n: number }).n);
  const rows = db.prepare(
    `SELECT people.*,
      (SELECT GROUP_CONCAT(email, ', ') FROM person_contacts c WHERE c.person_id = people.id) AS emails,
      (SELECT GROUP_CONCAT(platform, ', ') FROM (SELECT DISTINCT platform FROM person_sources s WHERE s.person_id = people.id)) AS platforms,
      (SELECT COUNT(*) FROM person_sources s WHERE s.person_id = people.id) AS source_count
     FROM people
     WHERE ${whereSql}
     ORDER BY people.last_updated_at DESC
     LIMIT ? OFFSET ?`,
  ).all(...params, pageSize, (page - 1) * pageSize);

  return { total, page, pageSize, rows };
}

export function getPerson(db: DatabaseSync, id: number) {
  const person = db.prepare("SELECT * FROM people WHERE id = ?").get(id);
  if (!person) return null;
  const sources = db.prepare("SELECT * FROM person_sources WHERE person_id = ? ORDER BY discovered_at DESC").all(id);
  const contacts = db.prepare("SELECT * FROM person_contacts WHERE person_id = ?").all(id);
  const skills = db.prepare("SELECT * FROM person_skills WHERE person_id = ?").all(id);
  const profiles = db.prepare("SELECT * FROM person_profiles WHERE person_id = ?").all(id);
  const verification = db.prepare("SELECT * FROM verification_results WHERE person_id = ?").all(id);
  const notes = db.prepare("SELECT * FROM person_notes WHERE person_id = ? ORDER BY created_at DESC").all(id);
  return { person, sources, contacts, skills, profiles, verification, notes };
}

export function updatePersonStatus(db: DatabaseSync, id: number, patch: { contact_status?: string; verification_status?: string; do_not_contact?: number; review_notes?: string }) {
  const current = db.prepare("SELECT id FROM people WHERE id = ?").get(id);
  if (!current) throw Error("Candidate not found");
  const sets: string[] = [];
  const values: Array<string | number> = [];
  if (patch.contact_status != null) {
    if (!["none", "reviewed", "contacted", "do_not_contact"].includes(patch.contact_status)) throw Error("Invalid contact status");
    sets.push("contact_status = ?");
    values.push(patch.contact_status);
  }
  if (patch.verification_status != null) {
    sets.push("verification_status = ?");
    values.push(patch.verification_status);
  }
  if (patch.do_not_contact != null) {
    sets.push("do_not_contact = ?");
    values.push(patch.do_not_contact ? 1 : 0);
    if (patch.do_not_contact) {
      sets.push("contact_status = ?");
      values.push("do_not_contact");
    }
  }
  if (patch.review_notes != null) {
    sets.push("review_notes = ?");
    values.push(String(patch.review_notes).slice(0, 100000));
  }
  if (!sets.length) throw Error("Nothing to save");
  sets.push("last_updated_at = ?");
  values.push(now());
  db.prepare("UPDATE people SET " + sets.join(", ") + " WHERE id = ?").run(...values, id);
  return getPerson(db, id);
}

export function addPersonNote(db: DatabaseSync, id: number, note: string) {
  if (!db.prepare("SELECT id FROM people WHERE id = ?").get(id)) throw Error("Candidate not found");
  const cleaned = String(note || "").trim();
  if (!cleaned) throw Error("Note required");
  db.prepare("INSERT INTO person_notes (person_id, note, created_at) VALUES (?, ?, ?)").run(id, cleaned.slice(0, 100000), now());
  return getPerson(db, id);
}

export function statistics(db: DatabaseSync) {
  const total = Number((db.prepare("SELECT COUNT(*) AS n FROM people").get() as { n: number }).n);
  const usBased = Number((db.prepare("SELECT COUNT(*) AS n FROM people WHERE location_class IN ('explicit_us','probable_us')").get() as { n: number }).n);
  const withEmail = Number((db.prepare("SELECT COUNT(DISTINCT person_id) AS n FROM person_contacts").get() as { n: number }).n);
  const withGithub = Number((db.prepare("SELECT COUNT(*) AS n FROM people WHERE github_url IS NOT NULL AND github_url != ''").get() as { n: number }).n);
  const withLinkedin = Number((db.prepare("SELECT COUNT(*) AS n FROM people WHERE linkedin_url IS NOT NULL AND linkedin_url != ''").get() as { n: number }).n);
  const freelancers = Number((db.prepare("SELECT COUNT(*) AS n FROM people WHERE freelance = 1").get() as { n: number }).n);
  const repeated = Number((db.prepare("SELECT COUNT(*) AS n FROM people WHERE (SELECT COUNT(*) FROM person_sources s WHERE s.person_id = people.id) > 1").get() as { n: number }).n);
  const dayAgo = new Date(Date.now() - 86400000).toISOString();
  const newly = Number((db.prepare("SELECT COUNT(*) AS n FROM people WHERE first_discovered_at >= ?").get(dayAgo) as { n: number }).n);
  const byPlatform = db.prepare("SELECT platform, COUNT(DISTINCT person_id) AS n FROM person_sources GROUP BY platform ORDER BY platform").all();
  const lastSync = db.prepare("SELECT platform, finished_at, status, saved FROM fetch_history WHERE finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT 12").all();
  return {
    totalUnique: total,
    newlyDiscovered: newly,
    usBased,
    withEmail,
    withGithub,
    withLinkedin,
    freelancers,
    repeated,
    byPlatform,
    lastSync,
  };
}

export function exportPeople(db: DatabaseSync, query: PeopleQuery, format: "json" | "csv") {
  const { rows } = listPeople(db, { ...query, page: 1, pageSize: 10000 });
  if (format === "json") return JSON.stringify(rows, null, 2);
  const headers = ["id", "full_name", "username", "platforms", "country", "state", "city", "emails", "github_url", "gitlab_url", "linkedin_url", "portfolio_url", "verification_status", "contact_status", "primary_stack"];
  const esc = (value: unknown) => {
    const textValue = value == null ? "" : String(value);
    return '"' + (/^\s*[=+@-]/.test(textValue) ? "'" : "") + textValue.replaceAll('"', '""') + '"';
  };
  return [headers.join(","), ...rows.map((row: any) => headers.map((key) => esc(row[key])).join(","))].join("\r\n");
}
