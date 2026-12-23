import type { DatabaseSync } from "node:sqlite";
import { profileLinks } from "../db.ts";
import { classifyJobicyLocation as classifyStatedLocation } from "../jobicy/parse.ts";

export type ManualQuery = { q?: string; location?: string; status?: string };

const reviewStatuses = ["none", "check", "send", "reject", "repeat"];
const textFields = ["full_name", "job_title", "location", "email", "github_url", "linkedin_url", "links", "bio"] as const;
const identityFields = ["email", "github_url", "linkedin_url"] as const;

function cleanValue(key: string, raw: unknown) {
  if (typeof raw !== "string") throw Error("Invalid " + key);
  if (raw.length > 100000) throw Error(key + " is too long");
  const value = raw.trim();
  if (key === "github_url") return profileLinks("github", value);
  // Country hosts such as uk.linkedin.com point to the same profile.
  if (key === "linkedin_url") return profileLinks("linkedin", value.replace(/\b[a-z]{2,3}\.(?=linkedin\.com)/gi, ""));
  return value;
}

function findDuplicate(db: DatabaseSync, values: Record<string, string>, exceptId = 0) {
  for (const key of identityFields) {
    if (!values[key]) continue;
    const found = db.prepare("SELECT id, full_name FROM manual_profiles WHERE lower(" + key + ") = lower(?) AND id <> ?").get(values[key], exceptId) as
      | { id: number; full_name: string }
      | undefined;
    if (found) return { ...found, field: key === "email" ? "email" : key === "github_url" ? "GitHub" : "LinkedIn" };
  }
  return null;
}

function assertNotDuplicate(db: DatabaseSync, values: Record<string, string>, exceptId = 0) {
  const same = findDuplicate(db, values, exceptId);
  if (same) throw Error("Already added: " + (same.full_name || "an unnamed person") + " has the same " + same.field);
}

export function addManualProfile(db: DatabaseSync, input: Record<string, unknown>) {
  const values: Record<string, string> = {};
  for (const key of textFields) values[key] = cleanValue(key, input[key] ?? "");
  if (!values.full_name && !identityFields.some((key) => values[key])) throw Error("Enter a name, email, GitHub, or LinkedIn");
  assertNotDuplicate(db, values);
  const at = new Date().toISOString();
  const result = db
    .prepare("INSERT INTO manual_profiles (" + textFields.join(", ") + ", location_status, created_at, updated_at) VALUES (" + textFields.map(() => "?").join(", ") + ", ?, ?, ?)")
    .run(...textFields.map((key) => values[key]), classifyStatedLocation(values.location).locationStatus, at, at);
  return getManualProfile(db, Number(result.lastInsertRowid)) as Record<string, unknown>;
}

export function listManualProfiles(db: DatabaseSync, query: ManualQuery = {}) {
  const where: string[] = ["1=1"];
  const params: string[] = [];
  if (query.location === "confirmed_us") where.push("location_status = 'confirmed_us'");
  else if (query.location === "unknown") where.push("location_status = 'unknown'");
  else if (query.location === "outside_us") where.push("location_status = 'outside_us'");
  if (query.status && reviewStatuses.includes(query.status)) {
    where.push("review_status = ?");
    params.push(query.status);
  }
  if (query.q) {
    where.push("(" + textFields.map((column) => column + " LIKE ?").join(" OR ") + ")");
    for (const _ of textFields) params.push("%" + query.q + "%");
  }
  const rows = db.prepare("SELECT * FROM manual_profiles WHERE " + where.join(" AND ") + " ORDER BY id").all(...params);
  return { total: rows.length, rows };
}

export function getManualProfile(db: DatabaseSync, id: number) {
  return db.prepare("SELECT * FROM manual_profiles WHERE id = ?").get(id) || null;
}

export function updateManualProfile(db: DatabaseSync, id: number, patch: Record<string, unknown>) {
  if (!getManualProfile(db, id)) throw Error("Profile not found");
  const saved: Record<string, string> = {};
  for (const key of textFields) {
    if (Object.prototype.hasOwnProperty.call(patch, key)) saved[key] = cleanValue(key, patch[key]);
  }
  if (Object.prototype.hasOwnProperty.call(patch, "review_status")) {
    if (!reviewStatuses.includes(String(patch.review_status))) throw Error("Invalid status");
    saved.review_status = String(patch.review_status);
  }
  const keys = Object.keys(saved);
  if (!keys.length) throw Error("Nothing to save");
  assertNotDuplicate(db, saved, id);
  if ("location" in saved) db.prepare("UPDATE manual_profiles SET location_status = ? WHERE id = ?").run(classifyStatedLocation(saved.location).locationStatus, id);
  db.prepare("UPDATE manual_profiles SET " + keys.map((key) => key + " = ?").join(", ") + ", updated_at = ? WHERE id = ?").run(
    ...keys.map((key) => saved[key]),
    new Date().toISOString(),
    id,
  );
  return { id, ...saved };
}

export function deleteManualProfile(db: DatabaseSync, id: number) {
  if (!db.prepare("DELETE FROM manual_profiles WHERE id = ?").run(id).changes) throw Error("Profile not found");
  return { id };
}

export function exportManual(db: DatabaseSync, query: ManualQuery, format: "json" | "csv") {
  const { rows } = listManualProfiles(db, query);
  if (format === "json") return JSON.stringify(rows, null, 2);
  const headers = ["review_status", "full_name", "job_title", "location", "email", "github_url", "linkedin_url", "links", "bio", "created_at"];
  const esc = (value: unknown) => {
    const textValue = value == null ? "" : String(value);
    return '"' + (/^\s*[=+@-]/.test(textValue) ? "'" : "") + textValue.replaceAll('"', '""') + '"';
  };
  return [headers.join(","), ...rows.map((row: any) => headers.map((key) => esc(row[key])).join(","))].join("\r\n");
}
