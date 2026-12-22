import type { DatabaseSync } from "node:sqlite";
import { profileLinks } from "../db.ts";
import { classifyJobicyLocation, type JobicyListingCard, type JobicyProfilePage } from "./parse.ts";

export function reclassifyJobicyLocations(db: DatabaseSync) {
  const rows = db.prepare("SELECT id, location, edited FROM jobicy_profiles").all() as Array<{ id: number; location: string | null; edited: string }>;
  const update = db.prepare("UPDATE jobicy_profiles SET location_status = ?, country = ?, state = ?, city = ? WHERE id = ?");
  for (const row of rows) {
    if (editedSet(row.edited || "").has("location")) continue;
    const info = classifyJobicyLocation(row.location || "");
    update.run(info.locationStatus, info.country, info.state, info.city, row.id);
  }
}

function now() {
  return new Date().toISOString();
}

export type JobicyQuery = {
  q?: string;
  location?: string;
  status?: string;
  tech?: string;
  linkedin?: string;
  github?: string;
  sort?: string;
  page?: number;
  pageSize?: number;
};

const reviewStatuses = ["none", "check", "send", "reject", "repeat"];
const profileFields = ["review_status", "full_name", "location", "member_since", "email", "github_url", "linkedin_url", "links", "bio", "job_title", "skills"] as const;

function editedSet(value: string) {
  return new Set(String(value || "").split(",").map((item) => item.trim()).filter(Boolean));
}

export function defaultJobicyLinks(row: { profile_url?: string | null; portfolio_url?: string | null }) {
  return [row.profile_url && "Jobicy " + row.profile_url, row.portfolio_url && "Website " + row.portfolio_url].filter(Boolean).join("\n");
}

export function upsertJobicyProfile(db: DatabaseSync, input: JobicyListingCard | JobicyProfilePage, extra: { profileChecked?: boolean } = {}) {
  const at = now();
  const existing = db.prepare("SELECT * FROM jobicy_profiles WHERE jobicy_id = ?").get(input.jobicyId) as Record<string, unknown> | undefined;
  const edited = editedSet(String(existing?.edited || ""));
  const locationInfo = classifyJobicyLocation(input.location || String(existing?.location || ""));
  const memberSince = "memberSince" in input ? input.memberSince : "";
  const github = "github" in input ? input.github : "";
  const linkedin = "linkedin" in input ? input.linkedin : "";
  const portfolio = "portfolio" in input ? input.portfolio : "";
  const next = {
    profile_url: input.profileUrl,
    full_name: edited.has("full_name") ? existing?.full_name : input.fullName || existing?.full_name || "",
    job_title: edited.has("job_title") ? existing?.job_title : input.jobTitle || existing?.job_title || "",
    location: edited.has("location") ? existing?.location : locationInfo.location || existing?.location || "",
    location_status: edited.has("location") ? existing?.location_status : locationInfo.locationStatus,
    country: edited.has("location") ? existing?.country : locationInfo.country,
    state: edited.has("location") ? existing?.state : locationInfo.state,
    city: edited.has("location") ? existing?.city : locationInfo.city,
    bio: edited.has("bio") ? existing?.bio : input.bio || existing?.bio || "",
    skills: edited.has("skills") ? existing?.skills : input.skills || existing?.skills || "",
    availability: input.availability || existing?.availability || "",
    experience_level: input.experienceLevel || existing?.experience_level || "",
    member_since: edited.has("member_since") ? existing?.member_since : memberSince || existing?.member_since || "",
    github_url: edited.has("github_url") ? existing?.github_url : github || existing?.github_url || "",
    linkedin_url: edited.has("linkedin_url") ? existing?.linkedin_url : linkedin || existing?.linkedin_url || "",
    portfolio_url: portfolio || existing?.portfolio_url || "",
    work_preference: ("workPreference" in input && input.workPreference) || existing?.work_preference || "",
    salary: ("salary" in input && input.salary) || existing?.salary || "",
    profile_checked: extra.profileChecked ? 1 : Number(existing?.profile_checked || 0),
  };
  if (!existing) {
    db.prepare(
      `INSERT INTO jobicy_profiles (
        jobicy_id, profile_url, full_name, job_title, location, location_status, country, state, city,
        bio, skills, availability, experience_level, member_since, email, github_url, linkedin_url, portfolio_url,
        links, work_preference, salary, review_status, edited, profile_checked, first_discovered_at, last_checked_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, '', ?, ?, 'none', '', ?, ?, ?)`,
    ).run(
      input.jobicyId,
      next.profile_url,
      next.full_name,
      next.job_title,
      next.location,
      next.location_status,
      next.country,
      next.state,
      next.city,
      next.bio,
      next.skills,
      next.availability,
      next.experience_level,
      next.member_since,
      next.github_url,
      next.linkedin_url,
      next.portfolio_url,
      next.work_preference,
      next.salary,
      next.profile_checked,
      at,
      at,
    );
    return { id: Number((db.prepare("SELECT id FROM jobicy_profiles WHERE jobicy_id = ?").get(input.jobicyId) as { id: number }).id), created: true };
  }
  db.prepare(
    `UPDATE jobicy_profiles SET
      profile_url = ?, full_name = ?, job_title = ?, location = ?, location_status = ?, country = ?, state = ?, city = ?,
      bio = ?, skills = ?, availability = ?, experience_level = ?, member_since = ?, github_url = ?, linkedin_url = ?,
      portfolio_url = ?, work_preference = ?, salary = ?, profile_checked = ?, last_checked_at = ?
     WHERE jobicy_id = ?`,
  ).run(
    next.profile_url,
    next.full_name,
    next.job_title,
    next.location,
    next.location_status,
    next.country,
    next.state,
    next.city,
    next.bio,
    next.skills,
    next.availability,
    next.experience_level,
    next.member_since,
    next.github_url,
    next.linkedin_url,
    next.portfolio_url,
    next.work_preference,
    next.salary,
    next.profile_checked,
    at,
    input.jobicyId,
  );
  return { id: Number(existing.id), created: false };
}

export function listJobicyProfiles(db: DatabaseSync, query: JobicyQuery = {}) {
  const where: string[] = ["1=1"];
  const params: Array<string | number> = [];
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(2000, Math.max(1, Number(query.pageSize) || 200));
  const location = query.location || "all";
  if (location === "confirmed_us" || location === "us") where.push("location_status = 'confirmed_us'");
  else if (location === "unknown") where.push("location_status = 'unknown'");
  else if (location === "outside_us") where.push("location_status = 'outside_us'");
  if (query.status && reviewStatuses.includes(query.status)) {
    where.push("COALESCE(review_status, 'none') = ?");
    params.push(query.status);
  }
  if (query.tech) {
    where.push("(skills LIKE ? OR job_title LIKE ?)");
    params.push("%" + query.tech + "%", "%" + query.tech + "%");
  }
  if (query.linkedin === "1") where.push("linkedin_url IS NOT NULL AND linkedin_url != ''");
  if (query.github === "1") where.push("github_url IS NOT NULL AND github_url != ''");
  if (query.q) {
    where.push("(full_name LIKE ? OR job_title LIKE ? OR location LIKE ? OR skills LIKE ? OR bio LIKE ? OR profile_url LIKE ?)");
    const like = "%" + query.q + "%";
    params.push(like, like, like, like, like, like);
  }
  const sortMap: Record<string, string> = {
    discovered: "first_discovered_at DESC",
    name: "full_name COLLATE NOCASE ASC",
    location: "location COLLATE NOCASE ASC",
    date: "member_since DESC",
  };
  const order = sortMap[query.sort || "discovered"] || sortMap.discovered;
  const whereSql = where.join(" AND ");
  const total = Number((db.prepare("SELECT COUNT(*) AS n FROM jobicy_profiles WHERE " + whereSql).get(...params) as { n: number }).n);
  const rows = db.prepare("SELECT * FROM jobicy_profiles WHERE " + whereSql + " ORDER BY " + order + " LIMIT ? OFFSET ?").all(...params, pageSize, (page - 1) * pageSize);
  return { total, page, pageSize, rows };
}

export function getJobicyProfile(db: DatabaseSync, id: number) {
  return db.prepare("SELECT * FROM jobicy_profiles WHERE id = ?").get(id) || null;
}

export function updateJobicyProfile(db: DatabaseSync, id: number, patch: Record<string, unknown>) {
  if (!Number.isInteger(id) || id < 1) throw Error("Invalid profile");
  const current = db.prepare("SELECT id, edited FROM jobicy_profiles WHERE id = ?").get(id) as { id: number; edited: string } | undefined;
  if (!current) throw Error("Profile not found");
  const saved: Record<string, string> = {};
  const edited = editedSet(current.edited || "");
  for (const key of profileFields) {
    if (!Object.prototype.hasOwnProperty.call(patch, key) && !(key === "review_status" && typeof patch.status === "string")) continue;
    const raw = key === "review_status" && typeof patch.review_status !== "string" ? patch.status : patch[key];
    if (typeof raw !== "string") throw Error("Invalid " + key);
    if (raw.length > 100000) throw Error(key + " is too long");
    if (key === "review_status" && !reviewStatuses.includes(raw)) throw Error("Invalid status");
    const value = key === "github_url" ? profileLinks("github", raw) : key === "linkedin_url" ? profileLinks("linkedin", raw) : raw;
    saved[key] = value;
    edited.add(key);
    db.prepare("UPDATE jobicy_profiles SET " + key + " = ? WHERE id = ?").run(value, id);
    if (key === "location") {
      const info = classifyJobicyLocation(value);
      db.prepare("UPDATE jobicy_profiles SET location_status = ?, country = ?, state = ?, city = ? WHERE id = ?").run(info.locationStatus, info.country, info.state, info.city, id);
    }
  }
  if (!Object.keys(saved).length) throw Error("Nothing to save");
  db.prepare("UPDATE jobicy_profiles SET edited = ? WHERE id = ?").run([...edited].join(","), id);
  return { id, ...saved };
}

export function exportJobicy(db: DatabaseSync, query: JobicyQuery, format: "json" | "csv") {
  const { rows } = listJobicyProfiles(db, { ...query, page: 1, pageSize: 10000, location: query.location || "all" });
  if (format === "json") return JSON.stringify(rows, null, 2);
  const headers = [
    "review_status",
    "full_name",
    "job_title",
    "email",
    "location",
    "location_status",
    "skills",
    "github_url",
    "linkedin_url",
    "portfolio_url",
    "profile_url",
    "member_since",
    "availability",
    "experience_level",
    "bio",
    "first_discovered_at",
    "last_checked_at",
  ];
  const esc = (value: unknown) => {
    const textValue = value == null ? "" : String(value);
    return '"' + (/^\s*[=+@-]/.test(textValue) ? "'" : "") + textValue.replaceAll('"', '""') + '"';
  };
  return [headers.join(","), ...rows.map((row: any) => headers.map((key) => esc(row[key])).join(","))].join("\r\n");
}

export function uncheckedJobicyProfiles(db: DatabaseSync, limit: number) {
  return db.prepare("SELECT id, jobicy_id, profile_url FROM jobicy_profiles WHERE profile_checked = 0 ORDER BY id LIMIT ?").all(Math.max(1, limit)) as Array<{
    id: number;
    jobicy_id: string;
    profile_url: string;
  }>;
}
