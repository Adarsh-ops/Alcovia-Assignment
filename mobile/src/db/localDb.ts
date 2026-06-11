import * as SQLite from "expo-sqlite";
import type { Subject, Chapter, Task, FocusSession, UserProfile, SyncOperation, TaskStatus } from "@shared/types";

let _db: SQLite.SQLiteDatabase | null = null;

export function getLocalDb(): SQLite.SQLiteDatabase {
  if (_db) return _db;
  _db = SQLite.openDatabaseSync("study_platform.db");
  return _db;
}

export function initLocalDb(): void {
  const db = getLocalDb();
  db.execSync("PRAGMA journal_mode = WAL;");
  db.execSync("PRAGMA foreign_keys = ON;");
  db.execSync(`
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
      subject_id TEXT NOT NULL,
      title TEXT NOT NULL,
      order_index INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      chapter_id TEXT NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'not_started',
      order_index INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT,
      vector_clock_json TEXT NOT NULL DEFAULT '{}'
    );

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

    CREATE TABLE IF NOT EXISTS sync_outbox (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      operation_id TEXT NOT NULL UNIQUE,
      type TEXT NOT NULL,
      payload TEXT NOT NULL,
      vector_clock TEXT NOT NULL,
      client_timestamp TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS applied_remote_operations (
      operation_id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS device_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    INSERT OR IGNORE INTO user_profile (id) VALUES ('student_001');
  `);
}

export function getMetaValue(key: string): string | null {
  const row = getLocalDb().getFirstSync<{ value: string }>(
    "SELECT value FROM device_meta WHERE key = ?", [key]
  );
  return row?.value ?? null;
}

export function setMetaValue(key: string, value: string): void {
  getLocalDb().runSync(
    "INSERT OR REPLACE INTO device_meta (key, value) VALUES (?, ?)", [key, value]
  );
}

export function getUserProfile(): UserProfile {
  const row = getLocalDb().getFirstSync<{
    id: string; focus_streak: number; total_coins: number;
    daily_focus_minutes: number; last_active_date: string;
  }>("SELECT * FROM user_profile WHERE id = 'student_001'");
  if (!row) throw new Error("User profile not seeded");
  return {
    id: row.id,
    focusStreak: row.focus_streak,
    totalCoins: row.total_coins,
    dailyFocusMinutes: row.daily_focus_minutes,
    lastActiveDate: row.last_active_date,
  };
}

export function applyUserProfilePatch(patch: Partial<UserProfile>): void {
  const db = getLocalDb();
  if (patch.focusStreak !== undefined)
    db.runSync("UPDATE user_profile SET focus_streak = ? WHERE id = 'student_001'", [patch.focusStreak]);
  if (patch.totalCoins !== undefined)
    db.runSync("UPDATE user_profile SET total_coins = ? WHERE id = 'student_001'", [patch.totalCoins]);
  if (patch.dailyFocusMinutes !== undefined)
    db.runSync("UPDATE user_profile SET daily_focus_minutes = ? WHERE id = 'student_001'", [patch.dailyFocusMinutes]);
  if (patch.lastActiveDate !== undefined)
    db.runSync("UPDATE user_profile SET last_active_date = ? WHERE id = 'student_001'", [patch.lastActiveDate]);
}

export function getAllSubjects(): Subject[] {
  return getLocalDb()
    .getAllSync<{ id: string; title: string; color_hex: string; created_at: string; deleted_at: string | null }>(
      "SELECT * FROM subjects WHERE deleted_at IS NULL ORDER BY created_at ASC"
    )
    .map((r) => ({ id: r.id, title: r.title, colorHex: r.color_hex, createdAt: r.created_at, deletedAt: r.deleted_at }));
}

export function insertSubject(s: Subject): void {
  getLocalDb().runSync(
    "INSERT OR IGNORE INTO subjects (id, title, color_hex, created_at) VALUES (?, ?, ?, ?)",
    [s.id, s.title, s.colorHex, s.createdAt]
  );
}

export function softDeleteSubject(id: string, deletedAt: string): void {
  getLocalDb().runSync("UPDATE subjects SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL", [deletedAt, id]);
}

export function getChaptersForSubject(subjectId: string): Chapter[] {
  return getLocalDb()
    .getAllSync<{ id: string; subject_id: string; title: string; order_index: number; created_at: string; deleted_at: string | null }>(
      "SELECT * FROM chapters WHERE subject_id = ? AND deleted_at IS NULL ORDER BY order_index ASC", [subjectId]
    )
    .map((r) => ({ id: r.id, subjectId: r.subject_id, title: r.title, orderIndex: r.order_index, createdAt: r.created_at, deletedAt: r.deleted_at }));
}

export function insertChapter(c: Chapter): void {
  getLocalDb().runSync(
    "INSERT OR IGNORE INTO chapters (id, subject_id, title, order_index, created_at) VALUES (?, ?, ?, ?, ?)",
    [c.id, c.subjectId, c.title, c.orderIndex, c.createdAt]
  );
}

export function softDeleteChapter(id: string, deletedAt: string): void {
  getLocalDb().runSync("UPDATE chapters SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL", [deletedAt, id]);
}

export function getTasksForChapter(chapterId: string): Task[] {
  return getLocalDb()
    .getAllSync<{
      id: string; chapter_id: string; title: string; status: string;
      order_index: number; created_at: string; updated_at: string; deleted_at: string | null;
    }>(
      "SELECT * FROM tasks WHERE chapter_id = ? AND deleted_at IS NULL ORDER BY order_index ASC", [chapterId]
    )
    .map((r) => ({
      id: r.id, chapterId: r.chapter_id, title: r.title, status: r.status as TaskStatus,
      orderIndex: r.order_index, createdAt: r.created_at, updatedAt: r.updated_at, deletedAt: r.deleted_at,
    }));
}

export function insertTask(t: Task): void {
  getLocalDb().runSync(
    "INSERT OR IGNORE INTO tasks (id, chapter_id, title, status, order_index, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [t.id, t.chapterId, t.title, t.status, t.orderIndex, t.createdAt, t.updatedAt]
  );
}

export function updateTaskStatus(taskId: string, status: TaskStatus, updatedAt: string, vectorClockJson: string): void {
  getLocalDb().runSync(
    "UPDATE tasks SET status = ?, updated_at = ?, vector_clock_json = ? WHERE id = ? AND deleted_at IS NULL",
    [status, updatedAt, vectorClockJson, taskId]
  );
}

export function softDeleteTask(id: string, deletedAt: string): void {
  getLocalDb().runSync("UPDATE tasks SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL", [deletedAt, id]);
}

export function getTaskVectorClock(taskId: string): Record<string, number> {
  const row = getLocalDb().getFirstSync<{ vector_clock_json: string }>(
    "SELECT vector_clock_json FROM tasks WHERE id = ?", [taskId]
  );
  return JSON.parse(row?.vector_clock_json ?? "{}");
}

export function insertSession(s: FocusSession): void {
  getLocalDb().runSync(
    "INSERT OR IGNORE INTO focus_sessions (id, duration_seconds, started_at) VALUES (?, ?, ?)",
    [s.id, s.durationSeconds, s.startedAt]
  );
}

export function endSession(
  sessionId: string, outcome: "success" | "failed", failureReason: string | null,
  endedAt: string, coinsAwarded: number, minutesLogged: number
): void {
  getLocalDb().runSync(
    "UPDATE focus_sessions SET outcome = ?, failure_reason = ?, ended_at = ?, coins_awarded = ?, minutes_logged = ? WHERE id = ?",
    [outcome, failureReason, endedAt, coinsAwarded, minutesLogged, sessionId]
  );
}

export function getRecentSessions(limit = 20): FocusSession[] {
  return getLocalDb()
    .getAllSync<{
      id: string; duration_seconds: number; started_at: string; ended_at: string | null;
      outcome: string | null; failure_reason: string | null; coins_awarded: number; minutes_logged: number;
    }>(
      "SELECT * FROM focus_sessions ORDER BY started_at DESC LIMIT ?", [limit]
    )
    .map((r) => ({
      id: r.id, durationSeconds: r.duration_seconds, startedAt: r.started_at,
      endedAt: r.ended_at, outcome: r.outcome as any, failureReason: r.failure_reason as any,
      coinsAwarded: r.coins_awarded, minutesLogged: r.minutes_logged,
    }));
}

export function enqueueOperation(op: SyncOperation): void {
  getLocalDb().runSync(
    "INSERT OR IGNORE INTO sync_outbox (operation_id, type, payload, vector_clock, client_timestamp) VALUES (?, ?, ?, ?, ?)",
    [op.operationId, op.type, JSON.stringify(op.payload), JSON.stringify(op.vectorClock), op.clientTimestamp]
  );
}

export function getPendingOperations(): SyncOperation[] {
  const deviceId = getMetaValue("deviceId") ?? "unknown";
  return getLocalDb()
    .getAllSync<{ operation_id: string; type: string; payload: string; vector_clock: string; client_timestamp: string }>(
      "SELECT operation_id, type, payload, vector_clock, client_timestamp FROM sync_outbox ORDER BY id ASC"
    )
    .map((r) => ({
      operationId: r.operation_id,
      deviceId,
      sequenceNumber: Number(r.operation_id.split(":")[1] ?? 0),
      type: r.type as any,
      payload: JSON.parse(r.payload),
      vectorClock: JSON.parse(r.vector_clock),
      clientTimestamp: r.client_timestamp,
    }));
}

export function removeFromOutbox(operationIds: string[]): void {
  if (operationIds.length === 0) return;
  const placeholders = operationIds.map(() => "?").join(",");
  getLocalDb().runSync(`DELETE FROM sync_outbox WHERE operation_id IN (${placeholders})`, operationIds);
}

export function getOutboxCount(): number {
  const row = getLocalDb().getFirstSync<{ count: number }>("SELECT COUNT(*) as count FROM sync_outbox");
  return row?.count ?? 0;
}

export function markRemoteOperationApplied(operationId: string): void {
  getLocalDb().runSync("INSERT OR IGNORE INTO applied_remote_operations (operation_id) VALUES (?)", [operationId]);
}

export function hasAppliedRemoteOperation(operationId: string): boolean {
  const row = getLocalDb().getFirstSync<{ operation_id: string }>(
    "SELECT operation_id FROM applied_remote_operations WHERE operation_id = ?", [operationId]
  );
  return !!row;
}
