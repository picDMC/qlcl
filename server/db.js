// Lớp truy cập dữ liệu dùng chung cho PostgreSQL (cloud) và SQLite (chạy thử cục bộ).
// SQL viết với dấu ? và được đổi sang $1,$2... khi dùng PostgreSQL.
const fs = require('fs');
const path = require('path');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  data TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS project_members (
  project_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  party TEXT NOT NULL,
  PRIMARY KEY (project_id, user_id)
);
CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  template_code TEXT NOT NULL,
  number TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'nhap',
  data TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_documents_project ON documents (project_id, deleted);
CREATE TABLE IF NOT EXISTS audit (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  user_id TEXT,
  action TEXT NOT NULL,
  ref TEXT,
  detail TEXT
);
`;

let driver = null;

function toPg(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => '$' + ++i);
}

async function init() {
  const url = process.env.DATABASE_URL;
  if (url) {
    const { Pool } = require('pg');
    const local = /localhost|127\.0\.0\.1/.test(url);
    const pool = new Pool({
      connectionString: url,
      ssl: process.env.PGSSL === 'disable' || local ? false : { rejectUnauthorized: false },
    });
    driver = {
      kind: 'postgres',
      async all(sql, p = []) { return (await pool.query(toPg(sql), p)).rows; },
      async get(sql, p = []) { return (await pool.query(toPg(sql), p)).rows[0] || null; },
      async run(sql, p = []) { const r = await pool.query(toPg(sql), p); return { changes: r.rowCount }; },
    };
    for (const stmt of SCHEMA.split(';').map((s) => s.trim()).filter(Boolean)) await pool.query(stmt);
  } else {
    const Database = require('better-sqlite3');
    const file = process.env.SQLITE_PATH || path.join(__dirname, '..', 'storage', 'app.db');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const db = new Database(file);
    db.pragma('journal_mode = WAL');
    db.exec(SCHEMA);
    driver = {
      kind: 'sqlite',
      async all(sql, p = []) { return db.prepare(sql).all(...p); },
      async get(sql, p = []) { return db.prepare(sql).get(...p) || null; },
      async run(sql, p = []) { const r = db.prepare(sql).run(...p); return { changes: r.changes }; },
    };
  }
  return driver;
}

module.exports = {
  init,
  kind: () => driver.kind,
  all: (s, p) => driver.all(s, p),
  get: (s, p) => driver.get(s, p),
  run: (s, p) => driver.run(s, p),
};
