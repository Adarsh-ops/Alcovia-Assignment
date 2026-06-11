import { Router } from "express";
import { getDb } from "../db/database";
import { processSyncBatch } from "../sync/syncEngine";
import type { SyncBatch } from "../../../shared/src/types";
import { HARDCODED_USER_ID } from "../../../shared/src/constants";

export const router = Router();

router.post("/sync", (req, res) => {
  const db = getDb();
  const batch = req.body as SyncBatch;

  if (!batch || !Array.isArray(batch.operations)) {
    return res.status(400).json({ error: "Invalid sync batch" });
  }

  try {
    const result = processSyncBatch(db, batch);
    res.json(result);
  } catch (err) {
    console.error("[sync] error:", err);
    res.status(500).json({ error: (err as Error).message });
  }
});

router.get("/state", (req, res) => {
  const db = getDb();
  const subjects = db.prepare("SELECT * FROM subjects WHERE deleted_at IS NULL").all();
  const chapters = db.prepare("SELECT * FROM chapters WHERE deleted_at IS NULL").all();
  const tasks = db.prepare("SELECT * FROM tasks WHERE deleted_at IS NULL").all();
  const sessions = db.prepare("SELECT * FROM focus_sessions ORDER BY started_at DESC LIMIT 50").all();
  const profile = db.prepare("SELECT * FROM user_profile WHERE id = ?").get(HARDCODED_USER_ID);
  res.json({ subjects, chapters, tasks, sessions, profile });
});

router.get("/dev/operation-log", (req, res) => {
  const db = getDb();
  const limit = Number(req.query.limit ?? 50);
  const rows = db.prepare(
    "SELECT server_sequence, operation_id, device_id, client_sequence, type, payload, vector_clock, client_timestamp, received_at FROM operation_log ORDER BY server_sequence DESC LIMIT ?"
  ).all(limit);
  res.json(rows);
});

router.get("/dev/notification-log", (_req, res) => {
  const db = getDb();
  const rows = db.prepare("SELECT * FROM notification_log ORDER BY dispatched_at DESC LIMIT 100").all();
  res.json(rows);
});

router.get("/dev/reward-ledger", (_req, res) => {
  const db = getDb();
  const rows = db.prepare("SELECT * FROM reward_ledger ORDER BY processed_at DESC LIMIT 100").all();
  res.json(rows);
});

router.get("/dev/user-profile", (_req, res) => {
  const db = getDb();
  const profile = db.prepare("SELECT * FROM user_profile WHERE id = ?").get(HARDCODED_USER_ID);
  res.json(profile ?? null);
});

router.post("/dev/reset", (_req, res) => {
  const db = getDb();
  db.exec(`
    DELETE FROM notification_log;
    DELETE FROM reward_ledger;
    DELETE FROM operation_log;
    DELETE FROM focus_sessions;
    DELETE FROM tasks;
    DELETE FROM chapters;
    DELETE FROM subjects;
    UPDATE user_profile SET focus_streak=0, total_coins=0, daily_focus_minutes=0, last_active_date='' WHERE id='student_001';
  `);
  res.json({ ok: true });
});
