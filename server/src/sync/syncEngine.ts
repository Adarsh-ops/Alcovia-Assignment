import type { Database } from "better-sqlite3";
import type { SyncOperation, SyncBatch, SyncResponse, TaskStatus, VectorClock } from "../../../shared/src/types";
import { resolveTaskStatusConflict, mergeClock, topologicalSort } from "../../../shared/src/crdt";
import { COINS_PER_SESSION, HARDCODED_USER_ID } from "../../../shared/src/constants";
import { dispatchSessionNotification } from "./notificationDispatcher";

export function processSyncBatch(db: Database, batch: SyncBatch): SyncResponse {
  const accepted: string[] = [];
  const rejected: Array<{ operationId: string; reason: string }> = [];

  const sorted = topologicalSort(batch.operations);

  db.transaction(() => {
    for (const op of sorted) {
      const result = applyOperation(db, op);
      if (result.ok) {
        accepted.push(op.operationId);
      } else {
        rejected.push({ operationId: op.operationId, reason: result.reason });
      }
    }
  })();

  const remoteOperations = getOperationsSince(db, batch.lastKnownServerSequence, batch.deviceId);
  const serverSequence = getCurrentServerSequence(db);

  return { accepted, rejected, remoteOperations, serverSequence };
}

type ApplyResult = { ok: true } | { ok: false; reason: string };

function applyOperation(db: Database, op: SyncOperation): ApplyResult {
  const existing = db
    .prepare("SELECT operation_id FROM operation_log WHERE operation_id = ?")
    .get(op.operationId);

  if (existing) return { ok: true };

  let result: ApplyResult;

  switch (op.type) {
    case "TASK_STATUS_CHANGED": result = applyTaskStatusChange(db, op); break;
    case "TASK_CREATED":        result = applyTaskCreated(db, op);       break;
    case "TASK_DELETED":        result = applyTaskDeleted(db, op);       break;
    case "CHAPTER_CREATED":     result = applyChapterCreated(db, op);    break;
    case "CHAPTER_DELETED":     result = applyChapterDeleted(db, op);    break;
    case "SUBJECT_CREATED":     result = applySubjectCreated(db, op);    break;
    case "SUBJECT_DELETED":     result = applySubjectDeleted(db, op);    break;
    case "SESSION_STARTED":     result = applySessionStarted(db, op);    break;
    case "SESSION_ENDED":       result = applySessionEnded(db, op);      break;
    default: return { ok: false, reason: `Unknown operation type: ${(op as any).type}` };
  }

  if (result.ok) persistToLog(db, op);
  return result;
}

function applyTaskStatusChange(db: Database, op: SyncOperation): ApplyResult {
  const { taskId, newStatus } = op.payload as { taskId: string; newStatus: TaskStatus };

  const task = db
    .prepare("SELECT id, status, vector_clock_json, deleted_at FROM tasks_with_clocks WHERE id = ?")
    .get(taskId) as { id: string; status: TaskStatus; vector_clock_json: string; deleted_at: string | null } | undefined;

  if (!task) return { ok: false, reason: `Task ${taskId} not found` };
  if (task.deleted_at) return { ok: true };

  const localClock: VectorClock = JSON.parse(task.vector_clock_json || "{}");
  const resolution = resolveTaskStatusConflict(
    { status: task.status, clock: localClock, operationId: getLastOpIdForTask(db, taskId) },
    { status: newStatus, clock: op.vectorClock, operationId: op.operationId }
  );

  if (resolution.winner === "remote" || resolution.winner === "merged") {
    const appliedStatus = resolution.winner === "merged" ? resolution.mergedStatus : newStatus;
    const mergedClock = mergeClock(localClock, op.vectorClock);
    db.prepare("UPDATE tasks SET status = ?, updated_at = ?, vector_clock_json = ? WHERE id = ? AND deleted_at IS NULL")
      .run(appliedStatus, op.clientTimestamp, JSON.stringify(mergedClock), taskId);
  }

  return { ok: true };
}

function applyTaskCreated(db: Database, op: SyncOperation): ApplyResult {
  const { taskId, chapterId, title, status, orderIndex, createdAt } = op.payload as {
    taskId: string; chapterId: string; title: string;
    status: TaskStatus; orderIndex: number; createdAt: string;
  };
  db.prepare(
    "INSERT OR IGNORE INTO tasks (id, chapter_id, title, status, order_index, created_at, updated_at, vector_clock_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(taskId, chapterId, title, status, orderIndex, createdAt, createdAt, JSON.stringify(op.vectorClock));
  return { ok: true };
}

function applyTaskDeleted(db: Database, op: SyncOperation): ApplyResult {
  const { taskId, deletedAt } = op.payload as { taskId: string; deletedAt: string };
  db.prepare("UPDATE tasks SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL").run(deletedAt, taskId);
  return { ok: true };
}

function applyChapterCreated(db: Database, op: SyncOperation): ApplyResult {
  const { chapterId, subjectId, title, orderIndex, createdAt } = op.payload as {
    chapterId: string; subjectId: string; title: string; orderIndex: number; createdAt: string;
  };
  db.prepare(
    "INSERT OR IGNORE INTO chapters (id, subject_id, title, order_index, created_at) VALUES (?, ?, ?, ?, ?)"
  ).run(chapterId, subjectId, title, orderIndex, createdAt);
  return { ok: true };
}

function applyChapterDeleted(db: Database, op: SyncOperation): ApplyResult {
  const { chapterId, deletedAt } = op.payload as { chapterId: string; deletedAt: string };
  db.prepare("UPDATE chapters SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL").run(deletedAt, chapterId);
  return { ok: true };
}

function applySubjectCreated(db: Database, op: SyncOperation): ApplyResult {
  const { subjectId, title, colorHex, createdAt } = op.payload as {
    subjectId: string; title: string; colorHex: string; createdAt: string;
  };
  db.prepare(
    "INSERT OR IGNORE INTO subjects (id, title, color_hex, created_at) VALUES (?, ?, ?, ?)"
  ).run(subjectId, title, colorHex, createdAt);
  return { ok: true };
}

function applySubjectDeleted(db: Database, op: SyncOperation): ApplyResult {
  const { subjectId, deletedAt } = op.payload as { subjectId: string; deletedAt: string };
  db.prepare("UPDATE subjects SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL").run(deletedAt, subjectId);
  return { ok: true };
}

function applySessionStarted(db: Database, op: SyncOperation): ApplyResult {
  const { sessionId, durationSeconds, startedAt } = op.payload as {
    sessionId: string; durationSeconds: number; startedAt: string;
  };
  db.prepare(
    "INSERT OR IGNORE INTO focus_sessions (id, duration_seconds, started_at) VALUES (?, ?, ?)"
  ).run(sessionId, durationSeconds, startedAt);
  return { ok: true };
}

function applySessionEnded(db: Database, op: SyncOperation): ApplyResult {
  const { sessionId, outcome, failureReason, endedAt } = op.payload as {
    sessionId: string; outcome: "success" | "failed"; failureReason?: string; endedAt: string;
  };

  const session = db
    .prepare("SELECT id, outcome FROM focus_sessions WHERE id = ?")
    .get(sessionId) as { id: string; outcome: string | null } | undefined;

  if (!session) return { ok: false, reason: `Session ${sessionId} not found` };
  if (session.outcome !== null) return { ok: true };

  db.prepare("UPDATE focus_sessions SET outcome = ?, failure_reason = ?, ended_at = ? WHERE id = ?")
    .run(outcome, failureReason ?? null, endedAt, sessionId);

  if (outcome === "success") awardSessionRewards(db, sessionId, endedAt);

  return { ok: true };
}

function awardSessionRewards(db: Database, sessionId: string, endedAt: string): void {
  const alreadyProcessed = db
    .prepare("SELECT session_id FROM reward_ledger WHERE session_id = ?")
    .get(sessionId);

  if (alreadyProcessed) return;

  const session = db
    .prepare("SELECT duration_seconds FROM focus_sessions WHERE id = ?")
    .get(sessionId) as { duration_seconds: number } | undefined;

  if (!session) return;

  const minutesLogged = Math.floor(session.duration_seconds / 60);
  const today = endedAt.slice(0, 10);

  const user = db
    .prepare("SELECT focus_streak, last_active_date, daily_focus_minutes FROM user_profile WHERE id = ?")
    .get(HARDCODED_USER_ID) as { focus_streak: number; last_active_date: string; daily_focus_minutes: number };

  const yesterday = previousDay(today);
  const newStreak =
    user.last_active_date === yesterday
      ? user.focus_streak + 1
      : user.last_active_date === today
      ? user.focus_streak
      : 1;

  const newDailyMinutes = user.last_active_date === today
    ? user.daily_focus_minutes + minutesLogged
    : minutesLogged;

  db.prepare(
    "UPDATE user_profile SET total_coins = total_coins + ?, daily_focus_minutes = ?, focus_streak = ?, last_active_date = ? WHERE id = ?"
  ).run(COINS_PER_SESSION, newDailyMinutes, newStreak, today, HARDCODED_USER_ID);

  db.prepare("UPDATE focus_sessions SET coins_awarded = ?, minutes_logged = ? WHERE id = ?")
    .run(COINS_PER_SESSION, minutesLogged, sessionId);

  db.prepare(
    "INSERT INTO reward_ledger (session_id, coins_awarded, minutes_logged, streak_after) VALUES (?, ?, ?, ?)"
  ).run(sessionId, COINS_PER_SESSION, minutesLogged, newStreak);

  setImmediate(() => {
    dispatchSessionNotification(db, {
      sessionId,
      coinsAwarded: COINS_PER_SESSION,
      newStreak,
      minutesLogged,
      idempotencyKey: sessionId,
    });
  });
}

function persistToLog(db: Database, op: SyncOperation): void {
  db.prepare(
    "INSERT OR IGNORE INTO operation_log (operation_id, device_id, client_sequence, type, payload, vector_clock, client_timestamp) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).run(
    op.operationId, op.deviceId, op.sequenceNumber, op.type,
    JSON.stringify(op.payload), JSON.stringify(op.vectorClock), op.clientTimestamp
  );
}

function getOperationsSince(db: Database, afterSequence: number, excludingDeviceId: string): SyncOperation[] {
  const rows = db.prepare(
    "SELECT operation_id, device_id, client_sequence, type, payload, vector_clock, client_timestamp FROM operation_log WHERE server_sequence > ? AND device_id != ? ORDER BY server_sequence ASC LIMIT 500"
  ).all(afterSequence, excludingDeviceId) as Array<{
    operation_id: string; device_id: string; client_sequence: number;
    type: string; payload: string; vector_clock: string; client_timestamp: string;
  }>;

  return rows.map((r) => ({
    operationId: r.operation_id,
    deviceId: r.device_id,
    sequenceNumber: r.client_sequence,
    type: r.type as any,
    payload: JSON.parse(r.payload),
    vectorClock: JSON.parse(r.vector_clock),
    clientTimestamp: r.client_timestamp,
  }));
}

function getCurrentServerSequence(db: Database): number {
  const row = db.prepare("SELECT MAX(server_sequence) as seq FROM operation_log").get() as { seq: number | null };
  return row.seq ?? 0;
}

function getLastOpIdForTask(db: Database, taskId: string): string {
  const row = db.prepare(
    "SELECT operation_id FROM operation_log WHERE json_extract(payload, '$.taskId') = ? ORDER BY server_sequence DESC LIMIT 1"
  ).get(taskId) as { operation_id: string } | undefined;
  return row?.operation_id ?? "";
}

function previousDay(dateStr: string): string {
  const d = new Date(dateStr);
  d.setDate(d.getDate() - 1);
  return d.toISOString().slice(0, 10);
}
