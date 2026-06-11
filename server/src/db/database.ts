import Database from "better-sqlite3";
import path from "path";

const DB_PATH = process.env.DB_PATH ?? path.join(process.cwd(), "study_platform.db");

let _db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (_db) return _db;
  _db = new Database(DB_PATH);
  _db.pragma("journal_mode = WAL");
  _db.pragma("foreign_keys = ON");
  return _db;
}

export function runMigrations(): void {
  const db = getDb();

  db.exec(`
    CREATE TABLE IF NOT EXISTS user_profile (
      id TEXT PRIMARY KEY,
      focus_streak INTEGER NOT NULL DEFAULT 0,
      total_coins INTEGER NOT NULL DEFAULT 0,
      daily_focus_minutes INTEGER NOT NULL DEFAULT 0,
      last_active_date TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS subjects (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      color_hex TEXT NOT NULL,
      created_at TEXT NOT NULL,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS chapters (
      id TEXT PRIMARY KEY,
      subject_id TEXT NOT NULL REFERENCES subjects(id),
      title TEXT NOT NULL,
      order_index INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      chapter_id TEXT NOT NULL REFERENCES chapters(id),
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'not_started',
      order_index INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT,
      vector_clock_json TEXT NOT NULL DEFAULT '{}'
    );

    CREATE VIEW IF NOT EXISTS tasks_with_clocks AS
      SELECT id, chapter_id, title, status, order_index, created_at, updated_at, deleted_at, vector_clock_json
      FROM tasks;

    CREATE TABLE IF NOT EXISTS focus_sessions (
      id TEXT PRIMARY KEY,
      duration_seconds INTEGER NOT NULL,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      outcome TEXT,
      failure_reason TEXT,
      coins_awarded INTEGER NOT NULL DEFAULT 0,
      minutes_logged INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS operation_log (
      server_sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      operation_id TEXT NOT NULL UNIQUE,
      device_id TEXT NOT NULL,
      client_sequence INTEGER NOT NULL,
      type TEXT NOT NULL,
      payload TEXT NOT NULL,
      vector_clock TEXT NOT NULL,
      client_timestamp TEXT NOT NULL,
      received_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_operation_log_device
      ON operation_log(device_id, client_sequence);

    CREATE TABLE IF NOT EXISTS reward_ledger (
      session_id TEXT PRIMARY KEY,
      coins_awarded INTEGER NOT NULL,
      minutes_logged INTEGER NOT NULL,
      streak_after INTEGER NOT NULL,
      processed_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notification_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL UNIQUE,
      payload TEXT NOT NULL,
      dispatched_at TEXT NOT NULL DEFAULT (datetime('now')),
      status TEXT NOT NULL DEFAULT 'pending',
      response_code INTEGER,
      error TEXT
    );

    INSERT OR IGNORE INTO user_profile (id, focus_streak, total_coins, daily_focus_minutes, last_active_date)
    VALUES ('student_001', 0, 0, 0, '');
  `);

  console.log("Migrations complete.");
}
