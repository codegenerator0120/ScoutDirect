import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { loadEnvFile } from "node:process";
import path from "node:path";
import { openDb } from "./db.ts";
import { backfillHnCandidates } from "./discovery/backfill-hn.ts";
import { repairCdnMergedSubstackProfiles } from "./substack/store.ts";
import { reclassifyJobicyLocations } from "./jobicy/store.ts";

if (existsSync(".env")) loadEnvFile(".env");

const discoverySchema = `
CREATE TABLE IF NOT EXISTS people (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name TEXT,
  username TEXT,
  country TEXT,
  state TEXT,
  city TEXT,
  timezone TEXT,
  location_class TEXT NOT NULL DEFAULT 'unknown',
  job_title TEXT,
  headline TEXT,
  years_experience REAL,
  experience_level TEXT,
  primary_stack TEXT,
  employment_preference TEXT,
  freelance INTEGER NOT NULL DEFAULT 0,
  contract INTEGER NOT NULL DEFAULT 0,
  full_time INTEGER NOT NULL DEFAULT 0,
  part_time INTEGER NOT NULL DEFAULT 0,
  remote INTEGER NOT NULL DEFAULT 0,
  hourly_rate TEXT,
  github_url TEXT,
  gitlab_url TEXT,
  linkedin_url TEXT,
  portfolio_url TEXT,
  resume_url TEXT,
  github_created_at TEXT,
  public_repo_count INTEGER,
  last_tech_activity TEXT,
  first_discovered_at TEXT NOT NULL,
  last_updated_at TEXT NOT NULL,
  verification_status TEXT NOT NULL DEFAULT 'unchecked',
  contact_status TEXT NOT NULL DEFAULT 'none',
  review_notes TEXT NOT NULL DEFAULT '',
  do_not_contact INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS person_sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  external_id TEXT NOT NULL,
  source_url TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  role_class TEXT NOT NULL DEFAULT 'uncertain',
  posted_at TEXT,
  discovered_at TEXT NOT NULL,
  UNIQUE(platform, external_id)
);

CREATE TABLE IF NOT EXISTS person_contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'unknown',
  source_url TEXT,
  ownership TEXT NOT NULL DEFAULT 'explicit',
  UNIQUE(person_id, email)
);

CREATE TABLE IF NOT EXISTS person_skills (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  skill TEXT NOT NULL,
  category TEXT NOT NULL,
  UNIQUE(person_id, skill)
);

CREATE TABLE IF NOT EXISTS person_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  url TEXT NOT NULL,
  meta_json TEXT NOT NULL DEFAULT '{}',
  UNIQUE(person_id, kind, url)
);

CREATE TABLE IF NOT EXISTS verification_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  check_name TEXT NOT NULL,
  status TEXT NOT NULL,
  evidence TEXT NOT NULL DEFAULT '',
  checked_at TEXT NOT NULL,
  UNIQUE(person_id, check_name)
);

CREATE TABLE IF NOT EXISTS fetch_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT NOT NULL,
  fetched INTEGER NOT NULL DEFAULT 0,
  saved INTEGER NOT NULL DEFAULT 0,
  message TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS fetch_errors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fetch_id INTEGER REFERENCES fetch_history(id) ON DELETE SET NULL,
  platform TEXT NOT NULL,
  error TEXT NOT NULL,
  at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS person_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  note TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS substack_feeds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  input_url TEXT NOT NULL,
  feed_url TEXT NOT NULL UNIQUE,
  publication_url TEXT,
  label TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_checked_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS substack_publications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  publication_url TEXT NOT NULL UNIQUE,
  feed_url TEXT NOT NULL,
  name TEXT,
  description TEXT,
  author_name TEXT,
  author_username TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS substack_articles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  publication_id INTEGER NOT NULL REFERENCES substack_publications(id) ON DELETE CASCADE,
  guid TEXT NOT NULL,
  title TEXT,
  url TEXT,
  published_at TEXT,
  summary TEXT,
  UNIQUE(publication_id, guid)
);

CREATE TABLE IF NOT EXISTS substack_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id INTEGER REFERENCES people(id) ON DELETE SET NULL,
  username TEXT,
  profile_url TEXT,
  about_url TEXT,
  publication_id INTEGER NOT NULL UNIQUE REFERENCES substack_publications(id) ON DELETE CASCADE,
  full_name TEXT,
  job_title TEXT,
  company TEXT,
  bio TEXT,
  skills TEXT,
  location_status TEXT NOT NULL DEFAULT 'unknown',
  location_evidence TEXT,
  country TEXT,
  state TEXT,
  city TEXT,
  identity_status TEXT NOT NULL DEFAULT 'unverified',
  identity_evidence TEXT,
  latest_article_title TEXT,
  latest_article_url TEXT,
  latest_published_at TEXT,
  availability TEXT,
  first_discovered_at TEXT NOT NULL,
  last_checked_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS substack_evidence (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL REFERENCES substack_profiles(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  source_url TEXT NOT NULL DEFAULT '',
  excerpt TEXT NOT NULL DEFAULT '',
  collected_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS jobicy_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  jobicy_id TEXT NOT NULL UNIQUE,
  profile_url TEXT NOT NULL,
  full_name TEXT,
  job_title TEXT,
  location TEXT,
  location_status TEXT NOT NULL DEFAULT 'unknown',
  country TEXT,
  state TEXT,
  city TEXT,
  bio TEXT,
  skills TEXT,
  availability TEXT,
  experience_level TEXT,
  member_since TEXT,
  email TEXT,
  github_url TEXT,
  linkedin_url TEXT,
  portfolio_url TEXT,
  links TEXT,
  work_preference TEXT,
  salary TEXT,
  review_status TEXT NOT NULL DEFAULT 'none',
  edited TEXT NOT NULL DEFAULT '',
  profile_checked INTEGER NOT NULL DEFAULT 0,
  first_discovered_at TEXT NOT NULL,
  last_checked_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS formation_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  formation_key TEXT NOT NULL UNIQUE,
  profile_url TEXT NOT NULL,
  full_name TEXT,
  job_title TEXT,
  company TEXT,
  roles TEXT,
  experience TEXT,
  bio TEXT,
  location TEXT,
  location_status TEXT NOT NULL DEFAULT 'unknown',
  landed_at TEXT,
  email TEXT,
  github_url TEXT,
  linkedin_url TEXT,
  portfolio_url TEXT,
  story_url TEXT,
  links TEXT,
  review_status TEXT NOT NULL DEFAULT 'none',
  edited TEXT NOT NULL DEFAULT '',
  first_discovered_at TEXT NOT NULL,
  last_checked_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS manual_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name TEXT NOT NULL DEFAULT '',
  job_title TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  location_status TEXT NOT NULL DEFAULT 'unknown',
  email TEXT NOT NULL DEFAULT '',
  github_url TEXT NOT NULL DEFAULT '',
  linkedin_url TEXT NOT NULL DEFAULT '',
  links TEXT NOT NULL DEFAULT '',
  bio TEXT NOT NULL DEFAULT '',
  review_status TEXT NOT NULL DEFAULT 'none',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_people_location ON people(country, state, city);
CREATE INDEX IF NOT EXISTS idx_jobicy_profiles_location ON jobicy_profiles(location_status, state);
CREATE INDEX IF NOT EXISTS idx_jobicy_profiles_status ON jobicy_profiles(review_status);
CREATE INDEX IF NOT EXISTS idx_substack_profiles_location ON substack_profiles(location_status, state);
CREATE INDEX IF NOT EXISTS idx_substack_profiles_identity ON substack_profiles(identity_status);
CREATE INDEX IF NOT EXISTS idx_substack_profiles_activity ON substack_profiles(latest_published_at);
CREATE INDEX IF NOT EXISTS idx_substack_profiles_username ON substack_profiles(username);
CREATE INDEX IF NOT EXISTS idx_people_contact_status ON people(contact_status);
CREATE INDEX IF NOT EXISTS idx_people_verification ON people(verification_status);
CREATE INDEX IF NOT EXISTS idx_people_github ON people(github_url);
CREATE INDEX IF NOT EXISTS idx_people_linkedin ON people(linkedin_url);
CREATE INDEX IF NOT EXISTS idx_person_sources_person ON person_sources(person_id);
CREATE INDEX IF NOT EXISTS idx_person_contacts_email ON person_contacts(email);
CREATE INDEX IF NOT EXISTS idx_person_skills_skill ON person_skills(skill);
CREATE INDEX IF NOT EXISTS idx_fetch_history_platform ON fetch_history(platform, started_at);
`;

export function backupDatabase(dbFile: string) {
  if (!dbFile || dbFile === ":memory:" || !existsSync(dbFile)) return null;
  const dir = path.join(path.dirname(path.resolve(dbFile)), "backups");
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dest = path.join(dir, path.basename(dbFile) + "." + stamp + ".bak");
  copyFileSync(dbFile, dest);
  return dest;
}

function ensureColumn(db: import("node:sqlite").DatabaseSync, table: string, column: string, ddl: string) {
  const columns = db.prepare("PRAGMA table_info(" + table + ")").all() as Array<{ name: string }>;
  if (!columns.some((item) => item.name === column)) db.exec("ALTER TABLE " + table + " ADD COLUMN " + ddl);
}

export function migrateDiscovery(db: import("node:sqlite").DatabaseSync) {
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(discoverySchema);
  ensureColumn(db, "substack_profiles", "about_url", "about_url TEXT");
  ensureColumn(db, "substack_profiles", "review_status", "review_status TEXT NOT NULL DEFAULT 'none'");
  ensureColumn(db, "substack_profiles", "location", "location TEXT");
  ensureColumn(db, "substack_profiles", "links", "links TEXT");
  ensureColumn(db, "substack_profiles", "edited", "edited TEXT NOT NULL DEFAULT ''");
  repairCdnMergedSubstackProfiles(db);
  reclassifyJobicyLocations(db);
  db.exec(`UPDATE substack_profiles
    SET about_url = (
      SELECT CASE
        WHEN pub.publication_url LIKE '%/' THEN pub.publication_url || 'about'
        ELSE pub.publication_url || '/about'
      END
      FROM substack_publications pub
      WHERE pub.id = substack_profiles.publication_id
    )
    WHERE about_url IS NULL OR about_url = ''`);
  const flag = db.prepare("SELECT value FROM app_settings WHERE key = 'hn_backfill_v1'").get() as { value: string } | undefined;
  if (!flag) {
    const hasLegacy = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'candidates'").get();
    if (hasLegacy) backfillHnCandidates(db);
    db.prepare(
      "INSERT INTO app_settings (key, value) VALUES ('hn_backfill_v1', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    ).run(new Date().toISOString());
  }
  return { ok: true };
}

export function openMigratedDb(file = process.env.DATABASE_PATH || "scout.db") {
  const db = openDb(file);
  migrateDiscovery(db);
  return db;
}

if (import.meta.main) {
  const file = process.env.DATABASE_PATH || "scout.db";
  const backup = existsSync(file) ? backupDatabase(file) : null;
  const db = openDb(file);
  migrateDiscovery(db);
  db.close();
  console.log("Migration complete" + (backup ? " (backup " + backup + ")" : ""));
}
