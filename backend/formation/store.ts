import type { DatabaseSync } from "node:sqlite";
import { profileLinks } from "../db.ts";
import { classifyJobicyLocation as classifyStatedLocation } from "../jobicy/parse.ts";

export type FormationQuery = {
  q?: string;
  location?: string;
  status?: string;
  role?: string;
  sort?: string;
  page?: number;
  pageSize?: number;
};

const reviewStatuses = ["none", "check", "send", "reject", "repeat"];
const profileFields = ["review_status", "full_name", "job_title", "location", "landed_at", "email", "github_url", "linkedin_url", "links", "bio"] as const;

function editedSet(value: string) {
  return new Set(String(value || "").split(",").map((item) => item.trim()).filter(Boolean));
}

export function listFormationProfiles(db: DatabaseSync, query: FormationQuery = {}) {
  const where: string[] = ["1=1"];
  const params: Array<string | number> = [];
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(2000, Math.max(1, Number(query.pageSize) || 200));
  if (query.location === "confirmed_us" || query.location === "us") where.push("location_status = 'confirmed_us'");
  else if (query.location === "unknown") where.push("location_status = 'unknown'");
  else if (query.location === "outside_us") where.push("location_status = 'outside_us'");
  if (query.status && reviewStatuses.includes(query.status)) {
    where.push("review_status = ?");
    params.push(query.status);
  }
  if (query.role) {
    where.push("roles LIKE ?");
    params.push("%" + query.role + "%");
  }
  if (query.q) {
    const columns = ["full_name", "job_title", "company", "roles", "location", "experience", "bio", "linkedin_url"];
    where.push("(" + columns.map((column) => column + " LIKE ?").join(" OR ") + ")");
    for (const _ of columns) params.push("%" + query.q + "%");
  }
  const sortMap: Record<string, string> = {
    discovered: "id ASC",
    name: "full_name COLLATE NOCASE ASC",
    location: "location COLLATE NOCASE ASC",
    date: "landed_at DESC",
  };
  const order = sortMap[query.sort || "discovered"] || sortMap.discovered;
  const whereSql = where.join(" AND ");
  const total = Number((db.prepare("SELECT COUNT(*) AS n FROM formation_profiles WHERE " + whereSql).get(...params) as { n: number }).n);
  const rows = db.prepare("SELECT * FROM formation_profiles WHERE " + whereSql + " ORDER BY " + order + " LIMIT ? OFFSET ?").all(...params, pageSize, (page - 1) * pageSize);
  return { total, page, pageSize, rows };
}

export function getFormationProfile(db: DatabaseSync, id: number) {
  return db.prepare("SELECT * FROM formation_profiles WHERE id = ?").get(id) || null;
}

export function updateFormationProfile(db: DatabaseSync, id: number, patch: Record<string, unknown>) {
  if (!Number.isInteger(id) || id < 1) throw Error("Invalid profile");
  const current = db.prepare("SELECT edited FROM formation_profiles WHERE id = ?").get(id) as { edited: string } | undefined;
  if (!current) throw Error("Profile not found");
  const saved: Record<string, string> = {};
  const edited = editedSet(current.edited);
  for (const key of profileFields) {
    if (!Object.prototype.hasOwnProperty.call(patch, key)) continue;
    const raw = patch[key];
    if (typeof raw !== "string") throw Error("Invalid " + key);
    if (raw.length > 100000) throw Error(key + " is too long");
    if (key === "review_status" && !reviewStatuses.includes(raw)) throw Error("Invalid status");
    const value = key === "github_url" ? profileLinks("github", raw) : key === "linkedin_url" ? profileLinks("linkedin", raw) : raw;
    saved[key] = value;
    edited.add(key);
    db.prepare("UPDATE formation_profiles SET " + key + " = ? WHERE id = ?").run(value, id);
    if (key === "location") {
      const info = classifyStatedLocation(value);
      db.prepare("UPDATE formation_profiles SET location_status = ? WHERE id = ?").run(info.locationStatus, id);
    }
  }
  if (!Object.keys(saved).length) throw Error("Nothing to save");
  db.prepare("UPDATE formation_profiles SET edited = ? WHERE id = ?").run([...edited].join(","), id);
  return { id, ...saved };
}

export function exportFormation(db: DatabaseSync, query: FormationQuery, format: "json" | "csv") {
  const { rows } = listFormationProfiles(db, { ...query, page: 1, pageSize: 2000 });
  if (format === "json") return JSON.stringify(rows, null, 2);
  const headers = ["review_status", "full_name", "job_title", "company", "roles", "location", "landed_at", "email", "github_url", "linkedin_url", "portfolio_url", "story_url", "experience", "bio", "first_discovered_at", "last_checked_at"];
  const esc = (value: unknown) => {
    const textValue = value == null ? "" : String(value);
    return '"' + (/^\s*[=+@-]/.test(textValue) ? "'" : "") + textValue.replaceAll('"', '""') + '"';
  };
  return [headers.join(","), ...rows.map((row: any) => headers.map((key) => esc(row[key])).join(","))].join("\r\n");
}
