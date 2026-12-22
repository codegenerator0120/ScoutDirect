import { chmodSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

export type StoredRow = {
  position: number;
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
  prior?: string;
  later?: string;
  repeatPost?: boolean;
};

export type StoredMonth = {
  demo: false;
  period: string;
  total: number;
  at: string;
  hidden?: number;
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
    edited TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (period, position)
  );
`;

function text(value: unknown) {
  return value == null ? "" : String(value);
}

export function profileLinks(kind: "github" | "linkedin", value: string) {
  return value
    .split(",")
    .map((part) => {
      let token = part.trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/+$/, "");
      if (!token) return "";
      token = token.split(/[?#]/)[0];
      if (kind === "github") {
        token = token.replace(/^github\.com\//i, "").split("/")[0];
        return token ? "github.com/" + token : "";
      }
      token = token.replace(/^linkedin\.com\/in\//i, "").replace(/^linkedin\.com\//i, "").split(/[/?#]/)[0];
      return token ? "linkedin.com/in/" + token : "";
    })
    .filter(Boolean)
    .join(", ");
}

const columns: Record<Exclude<keyof StoredRow, "position">, string> = {
  status: "status",
  author: "author",
  location: "location",
  date: "date",
  email: "email",
  profileEmail: "profile_email",
  github: "github",
  gh: "gh",
  repos: "repos",
  linkedin: "linkedin",
  li: "li",
  links: "links",
  linkNote: "link_note",
  pageEmail: "page_email",
  match: "match",
  source: "source",
  body: "body",
};

const columnNames = Object.keys(columns) as Array<keyof typeof columns>;

function editedSet(value: string) {
  return new Set(value.split(",").filter((name) => name in columns));
}

export function openDb(file: string) {
  const db = new DatabaseSync(file);
  if (file !== ":memory:") db.exec("PRAGMA journal_mode = WAL");
  db.exec(schema);
  const info = db.prepare("PRAGMA table_info(candidates)").all() as { name: string }[];
  if (!info.some((column) => column.name === "edited")) {
    db.exec("ALTER TABLE candidates ADD COLUMN edited TEXT NOT NULL DEFAULT ''");
    db.exec("UPDATE candidates SET edited = '" + columnNames.join(",") + "'");
  }
  if (file !== ":memory:") chmodSync(file, 0o600);
  return db;
}

export function updateCandidate(db: DatabaseSync, period: string, position: number, patch: Partial<StoredRow>) {
  if (!/^\d{4}-\d{2}$/.test(period) || !Number.isInteger(position) || position < 0) throw Error("Invalid candidate");
  const current = db.prepare("SELECT edited FROM candidates WHERE period = ? AND position = ?").get(period, position) as { edited: string } | undefined;
  if (!current) throw Error("Candidate not found");
  const sets: string[] = [];
  const values: Array<string | number> = [];
  const saved: Partial<StoredRow> = {};
  const edited = editedSet(current.edited || "");
  for (const key of columnNames) {
    if (!Object.prototype.hasOwnProperty.call(patch, key)) continue;
    const value = patch[key];
    if (typeof value !== "string") throw Error("Invalid " + key);
    if (key === "status" && !["none", "check", "send", "reject", "repeat"].includes(value)) throw Error("Invalid status");
    if (value.length > 100000) throw Error(key + " is too long");
    const stored = key === "github" || key === "linkedin" ? profileLinks(key, value) : value;
    saved[key] = stored;
    sets.push(columns[key] + " = ?");
    values.push(stored);
    edited.add(key);
  }
  if (!sets.length) throw Error("Nothing to save");
  sets.push("edited = ?");
  values.push([...edited].join(","));
  const result = db.prepare("UPDATE candidates SET " + sets.join(", ") + " WHERE period = ? AND position = ?").run(...values, period, position);
  if (result.changes !== 1) throw Error("Candidate not found");
  return saved;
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
        "none",
        text(row.author),
        text(row.location),
        text(row.date),
        text(row.email),
        text(row.profileEmail),
        profileLinks("github", text(row.github)),
        text(row.gh),
        text(row.repos),
        profileLinks("linkedin", text(row.linkedin)),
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

function rowValues(row: Partial<StoredRow>) {
  return columnNames.map((key) => {
    if (key === "status") return "none";
    if (key === "github" || key === "linkedin") return profileLinks(key, text(row[key]));
    return text(row[key]);
  });
}

export function clearEdits(db: DatabaseSync, period: string) {
  if (!/^\d{4}-\d{2}$/.test(period)) throw Error("Invalid period");
  db.prepare("UPDATE candidates SET edited = '' WHERE period = ?").run(period);
}

export function resetStatus(db: DatabaseSync, period: string) {
  if (!/^\d{4}-\d{2}$/.test(period)) throw Error("Invalid period");
  db.prepare("UPDATE candidates SET status = 'none' WHERE period = ?").run(period);
}

export function mergeMonth(db: DatabaseSync, data: { period?: string; total: number; at: string; rows: Partial<StoredRow>[] }) {
  const period = data.period || "";
  if (!/^\d{4}-\d{2}$/.test(period)) throw Error("Invalid period");
  const insert = db.prepare(
    `INSERT INTO candidates (
      period, position, status, author, location, date, email, profile_email, github, gh, repos,
      linkedin, li, links, link_note, page_email, match, source, body, edited
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '')`,
  );
  let added = 0;
  let updated = 0;
  let kept = 0;
  db.exec("BEGIN");
  try {
    const stored = db.prepare("SELECT * FROM candidates WHERE period = ?").all(period) as Record<string, string | number>[];
    const bySource = new Map<string, Record<string, string | number>>();
    let next = -1;
    for (const row of stored) {
      next = Math.max(next, Number(row.position));
      const source = text(row.source);
      if (source && !bySource.has(source)) bySource.set(source, row);
    }
    for (const row of data.rows) {
      const source = text(row.source);
      const found = source ? bySource.get(source) : undefined;
      if (!found) {
        next += 1;
        insert.run(period, next, ...rowValues(row));
        added += 1;
        if (source) {
          const storedRow: Record<string, string | number> = { position: next, edited: "", source };
          for (const key of columnNames) storedRow[columns[key]] = key === "status" ? "none" : key === "github" || key === "linkedin" ? profileLinks(key, text(row[key])) : text(row[key]);
          bySource.set(source, storedRow);
        }
        continue;
      }
      const edited = editedSet(text(found.edited));
      const sets: string[] = [];
      const values: string[] = [];
      for (const key of columnNames) {
        if (key === "status" || edited.has(key)) continue;
        const value = text(row[key]);
        if (value === text(found[columns[key]])) continue;
        sets.push(columns[key] + " = ?");
        values.push(value);
      }
      if (!sets.length) {
        kept += 1;
        continue;
      }
      db.prepare("UPDATE candidates SET " + sets.join(", ") + " WHERE period = ? AND position = ?").run(...values, period, Number(found.position));
      updated += 1;
      for (const key of columnNames) if (!edited.has(key)) found[columns[key]] = text(row[key]);
    }
    db.prepare(
      `INSERT INTO months (period, total, scanned_at) VALUES (?, ?, ?)
       ON CONFLICT(period) DO UPDATE SET total = excluded.total, scanned_at = excluded.scanned_at`,
    ).run(period, data.total, data.at);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return { added, updated, kept };
}

function storedRow(row: Record<string, string>): StoredRow {
  return {
    position: Number(row.position),
    status: row.status,
    author: row.author,
    location: row.location,
    date: row.date,
    email: row.email,
    profileEmail: row.profile_email,
    github: profileLinks("github", row.github),
    gh: row.gh,
    repos: row.repos,
    linkedin: profileLinks("linkedin", row.linkedin),
    li: row.li,
    links: row.links,
    linkNote: row.link_note,
    pageEmail: row.page_email,
    match: row.match,
    source: row.source,
    body: row.body,
  };
}

function profileKeys(row: { author?: string; email?: string; github?: string; linkedin?: string }) {
  const keys: string[] = [];
  const author = text(row.author).trim().toLowerCase();
  if (author) keys.push("hn:" + author);
  const github = profileLinks("github", text(row.github)).toLowerCase();
  if (github) keys.push("gh:" + github);
  const linkedin = profileLinks("linkedin", text(row.linkedin)).toLowerCase();
  if (linkedin) keys.push("li:" + linkedin);
  for (const email of text(row.email).toLowerCase().split(/,\s*/)) {
    if (email) keys.push("em:" + email);
  }
  return keys;
}

function newerPost(
  a: { period: string; date: string; position: number },
  b: { period: string; date: string; position: number },
) {
  return a.period.localeCompare(b.period) || a.date.localeCompare(b.date) || a.position - b.position;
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
    rows: rows.map(storedRow),
  };
}

export function readReviewMonth(db: DatabaseSync, period: string): StoredMonth | null {
  const month = readMonth(db, period);
  if (!month) return null;
  const all = db
    .prepare("SELECT period, position, author, email, github, linkedin, date FROM candidates")
    .all() as Array<{ period: string; position: number; author: string; email: string; github: string; linkedin: string; date: string }>;
  const parent = all.map((_, index) => index);
  const find = (index: number): number => (parent[index] === index ? index : (parent[index] = find(parent[index])));
  const unite = (a: number, b: number) => {
    a = find(a);
    b = find(b);
    if (a !== b) parent[b] = a;
  };
  const first = new Map<string, number>();
  all.forEach((row, index) => {
    for (const key of profileKeys(row)) {
      const seen = first.get(key);
      if (seen === undefined) first.set(key, index);
      else unite(seen, index);
    }
  });
  const clusters = new Map<number, number[]>();
  all.forEach((_, index) => {
    const root = find(index);
    const list = clusters.get(root) || [];
    list.push(index);
    clusters.set(root, list);
  });
  const latest = new Set<string>();
  const prior = new Map<string, string>();
  const later = new Map<string, string>();
  for (const indexes of clusters.values()) {
    indexes.sort((a, b) => newerPost(all[a], all[b]));
    const keep = all[indexes[indexes.length - 1]];
    latest.add(keep.period + ":" + keep.position);
    const earlier = [...new Set(indexes.slice(0, -1).map((index) => all[index].period).filter((item) => item !== keep.period))].sort();
    if (earlier.length) prior.set(keep.period + ":" + keep.position, earlier.join(", "));
    for (const index of indexes.slice(0, -1)) {
      const row = all[index];
      const newer = [...new Set(indexes.slice(indexes.indexOf(index) + 1).map((item) => all[item].period))].sort();
      if (newer.length) later.set(row.period + ":" + row.position, newer.join(", "));
    }
  }
  const rows = month.rows.map((row) => {
    const key = period + ":" + row.position;
    const seen = prior.get(key);
    const nextLater = later.get(key);
    const next = {
      ...row,
      ...(seen ? { prior: seen } : {}),
      ...(nextLater ? { later: nextLater, repeatPost: true } : {}),
    };
    if (next.repeatPost && next.status === "none") next.status = "repeat";
    return next;
  });
  return { ...month, rows };
}

export function latestPeriod(db: DatabaseSync) {
  const row = db.prepare("SELECT period FROM months ORDER BY period DESC LIMIT 1").get() as { period: string } | undefined;
  return row?.period || "";
}
