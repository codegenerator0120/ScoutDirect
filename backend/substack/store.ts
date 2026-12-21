import type { DatabaseSync } from "node:sqlite";
import { profileLinks } from "../db.ts";
import { normalizeGithub, normalizeLinkedin, normalizeUrl } from "../lib/normalize.ts";
import { isIgnoredWebsite, normalizePublicationUrl, normalizeSubstackProfileUrl, normalizeSubstackUsername } from "./urls.ts";

function now() {
  return new Date().toISOString();
}

export type SubstackQuery = {
  q?: string;
  location?: string;
  state?: string;
  role?: string;
  activity?: string;
  verification?: string;
  status?: string;
  tech?: string;
  availability?: string;
  linkedin?: string;
  github?: string;
  website?: string;
  duplicate?: string;
  sort?: string;
  page?: number;
  pageSize?: number;
};

export function findExistingPersonId(
  db: DatabaseSync,
  input: {
    username?: string | null;
    profileUrl?: string | null;
    publicationUrl?: string | null;
    github?: string | null;
    linkedin?: string | null;
    website?: string | null;
  },
) {
  const profileUrl = normalizeSubstackProfileUrl(input.profileUrl || input.username || "");
  if (profileUrl) {
    const row = db.prepare("SELECT person_id AS id FROM person_profiles WHERE kind = 'substack' AND url = ? LIMIT 1").get(profileUrl) as { id: number } | undefined;
    if (row) return row.id;
    const profile = db.prepare("SELECT person_id AS id FROM substack_profiles WHERE profile_url = ? AND person_id IS NOT NULL LIMIT 1").get(profileUrl) as { id: number } | undefined;
    if (profile) return profile.id;
  }
  const username = normalizeSubstackUsername(input.username || "");
  if (username) {
    const row = db.prepare("SELECT person_id AS id FROM substack_profiles WHERE username = ? AND person_id IS NOT NULL LIMIT 1").get(username) as { id: number } | undefined;
    if (row) return row.id;
  }
  const publicationUrl = normalizePublicationUrl(input.publicationUrl || "");
  if (publicationUrl) {
    const row = db
      .prepare(
        `SELECT sp.person_id AS id FROM substack_profiles sp
         JOIN substack_publications pub ON pub.id = sp.publication_id
         WHERE pub.publication_url = ? AND sp.person_id IS NOT NULL LIMIT 1`,
      )
      .get(publicationUrl) as { id: number } | undefined;
    if (row) return row.id;
  }
  const github = normalizeGithub(input.github || "");
  if (github) {
    const row = db.prepare("SELECT id FROM people WHERE github_url = ? LIMIT 1").get(github) as { id: number } | undefined;
    if (row) return row.id;
  }
  const linkedin = normalizeLinkedin(input.linkedin || "");
  if (linkedin) {
    const row = db.prepare("SELECT id FROM people WHERE linkedin_url = ? LIMIT 1").get(linkedin) as { id: number } | undefined;
    if (row) return row.id;
  }
  const website = normalizeUrl(input.website || "");
  if (website && !isIgnoredWebsite(website)) {
    const row = db.prepare("SELECT id FROM people WHERE portfolio_url = ? LIMIT 1").get(website) as { id: number } | undefined;
    if (row) return row.id;
  }
  return null;
}

function publicationUrlForProfile(db: DatabaseSync, publicationId: number) {
  const row = db.prepare("SELECT publication_url FROM substack_publications WHERE id = ?").get(publicationId) as { publication_url: string } | undefined;
  return row?.publication_url || "";
}

export function repairCdnMergedSubstackProfiles(db: DatabaseSync) {
  const shared = db
    .prepare(
      `SELECT person_id AS id FROM substack_profiles
       WHERE person_id IS NOT NULL
       GROUP BY person_id HAVING COUNT(*) > 1`,
    )
    .all() as Array<{ id: number }>;

  const at = now();
  let split = 0;
  for (const group of shared) {
    const person = db.prepare("SELECT id, username, portfolio_url FROM people WHERE id = ?").get(group.id) as
      | { id: number; username: string | null; portfolio_url: string | null }
      | undefined;
    if (!person) continue;
    if (!person.portfolio_url || !isIgnoredWebsite(person.portfolio_url)) continue;
    const profiles = db
      .prepare("SELECT id, username, full_name, profile_url, publication_id FROM substack_profiles WHERE person_id = ? ORDER BY id")
      .all(group.id) as Array<{ id: number; username: string | null; full_name: string | null; profile_url: string | null; publication_id: number }>;
    const keep = profiles.find((profile) => profile.username && profile.username === person.username) || profiles[0];
    db.prepare("UPDATE people SET github_url = NULL, linkedin_url = NULL, portfolio_url = NULL, full_name = ?, username = ? WHERE id = ?").run(
      keep.full_name,
      keep.username,
      person.id,
    );

    for (const profile of profiles) {
      if (profile.id === keep.id) continue;
      const created = db
        .prepare(
          `INSERT INTO people (full_name, username, first_discovered_at, last_updated_at, verification_status, contact_status, review_notes)
           VALUES (?, ?, ?, ?, 'unchecked', 'none', '')`,
        )
        .run(profile.full_name, profile.username, at, at);
      const personId = Number(created.lastInsertRowid);
      db.prepare("UPDATE substack_profiles SET person_id = ? WHERE id = ?").run(personId, profile.id);
      const publicationUrl = publicationUrlForProfile(db, profile.publication_id);
      if (publicationUrl) {
        db.prepare("UPDATE person_sources SET person_id = ? WHERE platform = 'substack' AND external_id = ?").run(personId, publicationUrl);
        db.prepare("UPDATE person_contacts SET person_id = ? WHERE person_id = ? AND source_url = ?").run(personId, person.id, publicationUrl);
      }
      if (profile.profile_url) {
        db.prepare("UPDATE person_profiles SET person_id = ? WHERE person_id = ? AND kind = 'substack' AND url = ?").run(personId, person.id, profile.profile_url);
      }
      split += 1;
    }
  }

  db.prepare(
    `UPDATE people SET portfolio_url = NULL
     WHERE portfolio_url LIKE '%substackcdn.com%' OR portfolio_url LIKE '%amazonaws.com%'`,
  ).run();
  return { split, shared: shared.length };
}

export function listFeeds(db: DatabaseSync) {
  return db.prepare("SELECT * FROM substack_feeds ORDER BY id DESC").all();
}

export function addFeed(db: DatabaseSync, input: { inputUrl: string; feedUrl: string; publicationUrl?: string | null; label?: string | null }) {
  const at = now();
  db.prepare(
    `INSERT INTO substack_feeds (input_url, feed_url, publication_url, label, enabled, created_at)
     VALUES (?, ?, ?, ?, 1, ?)
     ON CONFLICT(feed_url) DO UPDATE SET input_url = excluded.input_url, publication_url = COALESCE(excluded.publication_url, substack_feeds.publication_url), label = COALESCE(excluded.label, substack_feeds.label), enabled = 1`,
  ).run(input.inputUrl, input.feedUrl, input.publicationUrl || null, input.label || null, at);
  return db.prepare("SELECT * FROM substack_feeds WHERE feed_url = ?").get(input.feedUrl);
}

export function removeFeed(db: DatabaseSync, id: number) {
  const result = db.prepare("DELETE FROM substack_feeds WHERE id = ?").run(id);
  if (!result.changes) throw Error("Feed not found");
  return { ok: true };
}

function activityCutoff(activity?: string) {
  const hours: Record<string, number> = { "24h": 24, "3d": 72, "7d": 168, "30d": 720, "90d": 2160 };
  if (!activity || activity === "all" || !hours[activity]) return null;
  return new Date(Date.now() - hours[activity] * 3600 * 1000).toISOString();
}

function roleClause(role?: string) {
  if (!role) return null;
  const map: Record<string, string[]> = {
    software_engineer: ["Software Engineer", "Senior Software Engineer", "Staff Software Engineer", "Principal Engineer", "Engineering Manager", "Software Architect"],
    full_stack: ["Full Stack Developer", "Full Stack"],
    frontend: ["Frontend Developer", "Frontend"],
    backend: ["Backend Developer", "Backend"],
    ai_ml: ["AI Engineer", "Machine Learning Engineer", "AI/ML"],
    data: ["Data Engineer"],
    devops: ["DevOps Engineer", "Cloud Engineer"],
    other: ["Mobile Developer", "Python Developer", "JavaScript", "TypeScript", "Cybersecurity Engineer", "Independent Software Consultant", "Freelance Software Developer"],
  };
  return map[role] || [role];
}

export function listSubstackProfiles(db: DatabaseSync, query: SubstackQuery = {}) {
  const where: string[] = ["1=1"];
  const params: Array<string | number> = [];
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(200, Math.max(1, Number(query.pageSize) || 50));

  const location = query.location || "all";
  if (location === "confirmed_us" || location === "us") where.push("sp.location_status = 'confirmed_us'");
  else if (location === "unknown") where.push("sp.location_status = 'unknown'");
  else if (location === "outside_us") where.push("sp.location_status = 'outside_us'");

  if (query.state) {
    where.push("sp.state = ?");
    params.push(query.state.toUpperCase());
  }
  if (query.role) {
    const roles = roleClause(query.role) || [];
    where.push("(" + roles.map(() => "sp.job_title LIKE ?").join(" OR ") + ")");
    for (const role of roles) params.push("%" + role + "%");
  }
  const cutoff = activityCutoff(query.activity);
  if (cutoff) {
    where.push("sp.latest_published_at >= ?");
    params.push(cutoff);
  }
  if (query.verification) {
    where.push("sp.identity_status = ?");
    params.push(query.verification);
  }
  if (query.status && ["none", "check", "send", "reject", "repeat"].includes(query.status)) {
    where.push("COALESCE(sp.review_status, 'none') = ?");
    params.push(query.status);
  }
  if (query.tech) {
    where.push("(sp.skills LIKE ? OR people.primary_stack LIKE ?)");
    params.push("%" + query.tech + "%", "%" + query.tech + "%");
  }
  if (query.availability === "1") where.push("sp.availability = 'available'");
  if (query.linkedin === "1") where.push("people.linkedin_url IS NOT NULL AND people.linkedin_url != ''");
  if (query.github === "1") where.push("people.github_url IS NOT NULL AND people.github_url != ''");
  if (query.website === "1") where.push("people.portfolio_url IS NOT NULL AND people.portfolio_url != ''");
  if (query.duplicate === "1") where.push("(SELECT COUNT(*) FROM person_sources s WHERE s.person_id = people.id) > 1");
  if (query.duplicate === "0") where.push("(SELECT COUNT(*) FROM person_sources s WHERE s.person_id = people.id) <= 1");
  if (query.q) {
    where.push("(sp.full_name LIKE ? OR sp.username LIKE ? OR sp.job_title LIKE ? OR sp.bio LIKE ? OR sp.skills LIKE ? OR pub.name LIKE ? OR sp.about_url LIKE ?)");
    const like = "%" + query.q + "%";
    params.push(like, like, like, like, like, like, like);
  }

  const sortMap: Record<string, string> = {
    activity: "sp.latest_published_at DESC",
    discovered: "sp.first_discovered_at DESC",
    name: "sp.full_name COLLATE NOCASE ASC",
    location: "sp.state ASC, sp.city ASC",
    verification: "sp.identity_status ASC",
  };
  const order = sortMap[query.sort || "activity"] || sortMap.activity;
  const whereSql = where.join(" AND ");
  const fromSql = `FROM substack_profiles sp
    LEFT JOIN people ON people.id = sp.person_id
    LEFT JOIN substack_publications pub ON pub.id = sp.publication_id
    WHERE ${whereSql}`;
  const total = Number((db.prepare("SELECT COUNT(*) AS n " + fromSql).get(...params) as { n: number }).n);
  const rows = db.prepare(
    `SELECT sp.*, people.github_url, people.linkedin_url, people.portfolio_url, people.country AS person_country,
      pub.name AS publication_name, pub.publication_url, pub.feed_url,
      (SELECT email FROM person_contacts c WHERE c.person_id = people.id ORDER BY c.id LIMIT 1) AS email,
      (SELECT COUNT(*) FROM person_sources s WHERE s.person_id = people.id) AS source_count
     ${fromSql}
     ORDER BY ${order}
     LIMIT ? OFFSET ?`,
  ).all(...params, pageSize, (page - 1) * pageSize);
  return { total, page, pageSize, rows };
}

export function getSubstackProfile(db: DatabaseSync, id: number) {
  const profile = db.prepare(
    `SELECT sp.*, people.github_url, people.linkedin_url, people.portfolio_url, people.id AS linked_person_id,
      pub.name AS publication_name, pub.publication_url, pub.feed_url, pub.description AS publication_description,
      (SELECT email FROM person_contacts c WHERE c.person_id = people.id ORDER BY c.id LIMIT 1) AS email
     FROM substack_profiles sp
     LEFT JOIN people ON people.id = sp.person_id
     LEFT JOIN substack_publications pub ON pub.id = sp.publication_id
     WHERE sp.id = ?`,
  ).get(id);
  if (!profile) return null;
  const articles = db.prepare("SELECT * FROM substack_articles WHERE publication_id = ? ORDER BY published_at DESC LIMIT 20").all((profile as any).publication_id);
  const evidence = db.prepare("SELECT * FROM substack_evidence WHERE profile_id = ? ORDER BY id DESC").all(id);
  return { profile, articles, evidence };
}

const reviewStatuses = ["none", "check", "send", "reject", "repeat"];
const profileFields = ["review_status", "full_name", "location", "latest_published_at", "email", "github_url", "linkedin_url", "links", "bio", "job_title", "company"] as const;

function editedSet(value: string) {
  return new Set(String(value || "").split(",").map((item) => item.trim()).filter(Boolean));
}

function ensurePersonId(db: DatabaseSync, profile: { id: number; person_id: number | null; full_name: string | null; username: string | null }) {
  if (profile.person_id) return profile.person_id;
  const at = now();
  const result = db
    .prepare(
      `INSERT INTO people (
        full_name, username, first_discovered_at, last_updated_at, verification_status, contact_status, review_notes
      ) VALUES (?, ?, ?, ?, 'unchecked', 'none', '')`,
    )
    .run(profile.full_name, profile.username, at, at);
  const personId = Number(result.lastInsertRowid);
  db.prepare("UPDATE substack_profiles SET person_id = ? WHERE id = ?").run(personId, profile.id);
  return personId;
}

export function updateSubstackProfile(db: DatabaseSync, id: number, patch: Record<string, unknown>) {
  if (!Number.isInteger(id) || id < 1) throw Error("Invalid profile");
  const current = db.prepare("SELECT id, person_id, full_name, username, edited FROM substack_profiles WHERE id = ?").get(id) as
    | { id: number; person_id: number | null; full_name: string | null; username: string | null; edited: string }
    | undefined;
  if (!current) throw Error("Profile not found");
  const saved: Record<string, string> = {};
  const edited = editedSet(current.edited || "");
  let personId = current.person_id;
  for (const key of profileFields) {
    if (!Object.prototype.hasOwnProperty.call(patch, key) && !(key === "review_status" && typeof patch.status === "string")) continue;
    const raw = key === "review_status" && typeof patch.review_status !== "string" ? patch.status : patch[key];
    if (typeof raw !== "string") throw Error("Invalid " + key);
    if (raw.length > 100000) throw Error(key + " is too long");
    if (key === "review_status" && !reviewStatuses.includes(raw)) throw Error("Invalid status");
    const value = key === "github_url" ? profileLinks("github", raw) : key === "linkedin_url" ? profileLinks("linkedin", raw) : raw;
    saved[key] = value;
    edited.add(key);
    if (key === "email" || key === "github_url" || key === "linkedin_url") {
      personId = ensurePersonId(db, { ...current, person_id: personId });
    }
    if (key === "email") {
      db.prepare("DELETE FROM person_contacts WHERE person_id = ?").run(personId);
      if (value.trim()) {
        db.prepare("INSERT INTO person_contacts (person_id, email, kind, ownership) VALUES (?, ?, 'unknown', 'explicit')").run(personId, value.trim());
      }
    } else if (key === "github_url" || key === "linkedin_url") {
      db.prepare("UPDATE people SET " + key + " = ? WHERE id = ?").run(value || null, personId);
    } else {
      db.prepare("UPDATE substack_profiles SET " + key + " = ? WHERE id = ?").run(value, id);
    }
  }
  if (!Object.keys(saved).length) throw Error("Nothing to save");
  db.prepare("UPDATE substack_profiles SET edited = ? WHERE id = ?").run([...edited].join(","), id);
  return { id, ...saved };
}

export function exportSubstack(db: DatabaseSync, query: SubstackQuery, format: "json" | "csv" | "xlsx") {
  const { rows } = listSubstackProfiles(db, { ...query, page: 1, pageSize: 10000, location: query.location || "all" });
  if (format === "json") return JSON.stringify(rows, null, 2);
  const headers = [
    "review_status",
    "full_name",
    "job_title",
    "email",
    "location",
    "links",
    "location_status",
    "city",
    "state",
    "country",
    "company",
    "skills",
    "username",
    "profile_url",
    "about_url",
    "publication_url",
    "feed_url",
    "linkedin_url",
    "github_url",
    "portfolio_url",
    "latest_article_title",
    "latest_article_url",
    "latest_published_at",
    "identity_status",
    "identity_evidence",
    "location_evidence",
    "availability",
    "first_discovered_at",
    "last_checked_at",
  ];
  const esc = (value: unknown) => {
    const textValue = value == null ? "" : String(value);
    return '"' + (/^\s*[=+@-]/.test(textValue) ? "'" : "") + textValue.replaceAll('"', '""') + '"';
  };
  if (format === "csv") {
    return [headers.join(","), ...rows.map((row: any) => headers.map((key) => esc(row[key])).join(","))].join("\r\n");
  }
  const xmlEsc = (value: unknown) =>
    String(value == null ? "" : value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  const cells = (values: unknown[]) => values.map((value) => "<Cell><Data ss:Type=\"String\">" + xmlEsc(value) + "</Data></Cell>").join("");
  return (
    '<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?>' +
    '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">' +
    "<Worksheet ss:Name=\"Substack\"><Table>" +
    "<Row>" + cells(headers) + "</Row>" +
    rows.map((row: any) => "<Row>" + cells(headers.map((key) => row[key])) + "</Row>").join("") +
    "</Table></Worksheet></Workbook>"
  );
}
