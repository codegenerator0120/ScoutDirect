import { chmodSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

export type StoredRow = {
  status: string;
  author: string;
  location: string;
  date: string;
  email: string;
  profileEmail: string;
  github: string;
  gh: string;
  repos: string;
  linkedin: string;
  li: string;
  links: string;
  linkNote: string;
  pageEmail: string;
  match: string;
  source: string;
  body: string;
};

export type StoredMonth = {
  demo: false;
  period: string;
  total: number;
  at: string;
  rows: StoredRow[];
};

const schema = `
  CREATE TABLE IF NOT EXISTS months (
    period TEXT PRIMARY KEY,
    total INTEGER NOT NULL,
    scanned_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS candidates (
    period TEXT NOT NULL,
    position INTEGER NOT NULL,
    status TEXT NOT NULL,
    author TEXT NOT NULL,
    location TEXT NOT NULL,
    date TEXT NOT NULL,
    email TEXT NOT NULL,
    profile_email TEXT NOT NULL,
    github TEXT NOT NULL,
    gh TEXT NOT NULL,
    repos TEXT NOT NULL,
    linkedin TEXT NOT NULL,
    li TEXT NOT NULL,
    links TEXT NOT NULL,
    link_note TEXT NOT NULL,
    page_email TEXT NOT NULL,
    match TEXT NOT NULL,
    source TEXT NOT NULL,
    body TEXT NOT NULL,
    PRIMARY KEY (period, position)
  );
`;

export function openDb(file: string) {
  const db = new DatabaseSync(file);
  if (file !== ":memory:") db.exec("PRAGMA journal_mode = WAL");
  db.exec(schema);
  if (file !== ":memory:") chmodSync(file, 0o600);
  return db;
}

function text(value: unknown) {
  return value == null ? "" : String(value);
}

export function hasMonth(db: DatabaseSync, period: string) {
  return Boolean(db.prepare("SELECT 1 AS ok FROM months WHERE period = ?").get(period));
}

export function listPeriods(db: DatabaseSync) {
  return db
    .prepare("SELECT period FROM months ORDER BY period")
    .all()
    .map((row) => String((row as { period: string }).period));
}

export function saveMonth(db: DatabaseSync, data: { period?: string; total: number; at: string; rows: Partial<StoredRow>[] }) {
  const period = data.period || "";
  if (!/^\d{4}-\d{2}$/.test(period)) throw Error("Invalid period");
  const insert = db.prepare(
    `INSERT INTO candidates (
      period, position, status, author, location, date, email, profile_email, github, gh, repos,
      linkedin, li, links, link_note, page_email, match, source, body
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  db.exec("BEGIN");
  try {
    db.prepare("DELETE FROM candidates WHERE period = ?").run(period);
    db.prepare(
      `INSERT INTO months (period, total, scanned_at) VALUES (?, ?, ?)
       ON CONFLICT(period) DO UPDATE SET total = excluded.total, scanned_at = excluded.scanned_at`,
    ).run(period, data.total, data.at);
    data.rows.forEach((row, position) => {
      insert.run(
        period,
        position,
        text(row.status),
        text(row.author),
        text(row.location),
        text(row.date),
        text(row.email),
        text(row.profileEmail),
        text(row.github),
        text(row.gh),
        text(row.repos),
        text(row.linkedin),
        text(row.li),
        text(row.links),
        text(row.linkNote),
        text(row.pageEmail),
        text(row.match),
        text(row.source),
        text(row.body),
      );
    });
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function readMonth(db: DatabaseSync, period: string): StoredMonth | null {
  const month = db.prepare("SELECT period, total, scanned_at FROM months WHERE period = ?").get(period) as
    | { period: string; total: number; scanned_at: string }
    | undefined;
  if (!month) return null;
  const rows = db
    .prepare("SELECT * FROM candidates WHERE period = ? ORDER BY position")
    .all(period) as Record<string, string>[];
  return {
    demo: false,
    period: month.period,
    total: month.total,
    at: month.scanned_at,
    rows: rows.map((row) => ({
      status: row.status,
      author: row.author,
      location: row.location,
      date: row.date,
      email: row.email,
      profileEmail: row.profile_email,
      github: row.github,
      gh: row.gh,
      repos: row.repos,
      linkedin: row.linkedin,
      li: row.li,
      links: row.links,
      linkNote: row.link_note,
      pageEmail: row.page_email,
      match: row.match,
      source: row.source,
      body: row.body,
    })),
  };
}

export function latestPeriod(db: DatabaseSync) {
  const row = db.prepare("SELECT period FROM months ORDER BY period DESC LIMIT 1").get() as { period: string } | undefined;
  return row?.period || "";
}
