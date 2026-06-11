import * as SQLite from "expo-sqlite";
import { v4 as uuidv4 } from "uuid";
import {
  getLocalDb, getMetaValue, setMetaValue,
  getPendingOperations, removeFromOutbox, markRemoteOperationApplied,
  hasAppliedRemoteOperation, insertSubject, insertChapter, insertTask,
  softDeleteSubject, softDeleteChapter, softDeleteTask,
  updateTaskStatus, insertSession, endSession,
  applyUserProfilePatch, getUserProfile,
} from "../db/localDb";
import { mergeClock, resolveTaskStatusConflict, topologicalSort } from "@shared/crdt";
import { COINS_PER_SESSION } from "@shared/constants";
import type { SyncOperation, SyncBatch, SyncResponse, TaskStatus, VectorClock } from "@shared/types";

const SERVER_URL = process.env.EXPO_PUBLIC_SERVER_URL ?? "http://localhost:3000";

export function getOrCreateDeviceId(): string {
  let id = getMetaValue("deviceId");
  if (!id) {
    id = `device_${uuidv4().slice(0, 8)}`;
    setMetaValue("deviceId", id);
  }
  return id;
}

function getVectorClock(): VectorClock {
  return JSON.parse(getMetaValue("vectorClock") ?? "{}");
}

function setVectorClock(clock: VectorClock): void {
  setMetaValue("vectorClock", JSON.stringify(clock));
}

function getLocalSequence(): number {
  return Number(getMetaValue("localSequence") ?? "0");
}

function incrementLocalSequence(): number {
  const next = getLocalSequence() + 1;
  setMetaValue("localSequence", String(next));
  return next;
}

function getLastServerSequence(): number {
  return Number(getMetaValue("lastServerSequence") ?? "0");
}

function setLastServerSequence(seq: number): void {
  setMetaValue("lastServerSequence", String(seq));
}

export function buildOperation(
  type: SyncOperation["type"],
  payload: Record<string, unknown>
): SyncOperation {
  const deviceId = getOrCreateDeviceId();
  const seq = incrementLocalSequence();
  const clock = getVectorClock();
  const newClock: VectorClock = { ...clock, [deviceId]: (clock[deviceId] ?? 0) + 1 };
  setVectorClock(newClock);
  return {
    operationId: `${deviceId}:${seq}`,
    deviceId,
    sequenceNumber: seq,
    type,
    payload,
    vectorClock: newClock,
    clientTimestamp: new Date().toISOString(),
  };
}

export async function runSync(): Promise<{ synced: number; received: number } | null> {
  const deviceId = getOrCreateDeviceId();
  const pending = getPendingOperations();
  const lastKnownServerSequence = getLastServerSequence();

  const batch: SyncBatch = {
    deviceId,
    operations: pending,
    lastKnownServerSequence,
  };

  const response = await fetch(`${SERVER_URL}/api/sync`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(batch),
  });

  if (!response.ok) {
    throw new Error(`Sync failed: ${response.status} ${response.statusText}`);
  }

  const result: SyncResponse = await response.json();

  removeFromOutbox(result.accepted);

  const sorted = topologicalSort(result.remoteOperations);
  for (const op of sorted) {
    if (!hasAppliedRemoteOperation(op.operationId)) {
      applyRemoteOperation(op);
      markRemoteOperationApplied(op.operationId);
    }
  }

  if (result.serverSequence > lastKnownServerSequence) {
    setLastServerSequence(result.serverSequence);
  }

  return { synced: result.accepted.length, received: result.remoteOperations.length };
}

export async function reconcileServerProfile(): Promise<void> {
  try {
    const response = await fetch(`${SERVER_URL}/api/dev/user-profile`);
    if (!response.ok) return;
    const profile = await response.json();
    if (!profile) return;
    applyUserProfilePatch({
      focusStreak: profile.focus_streak,
      totalCoins: profile.total_coins,
      dailyFocusMinutes: profile.daily_focus_minutes,
      lastActiveDate: profile.last_active_date,
    });
  } catch {}
}

function applyRemoteOperation(op: SyncOperation): void {
  try {
    switch (op.type) {
      case "SUBJECT_CREATED": {
        const { subjectId, title, colorHex, createdAt } = op.payload as any;
        insertSubject({ id: subjectId, title, colorHex, createdAt, deletedAt: null });
        break;
      }
      case "SUBJECT_DELETED": {
        const { subjectId, deletedAt } = op.payload as any;
        softDeleteSubject(subjectId, deletedAt);
        break;
      }
      case "CHAPTER_CREATED": {
        const { chapterId, subjectId, title, orderIndex, createdAt } = op.payload as any;
        insertChapter({ id: chapterId, subjectId, title, orderIndex, createdAt, deletedAt: null });
        break;
      }
      case "CHAPTER_DELETED": {
        const { chapterId, deletedAt } = op.payload as any;
        softDeleteChapter(chapterId, deletedAt);
        break;
      }
      case "TASK_CREATED": {
        const { taskId, chapterId, title, status, orderIndex, createdAt } = op.payload as any;
        insertTask({ id: taskId, chapterId, title, status, orderIndex, createdAt, updatedAt: createdAt, deletedAt: null });
        break;
      }
      case "TASK_DELETED": {
        const { taskId, deletedAt } = op.payload as any;
        softDeleteTask(taskId, deletedAt);
        break;
      }
      case "TASK_STATUS_CHANGED": {
        const { taskId, newStatus } = op.payload as { taskId: string; newStatus: TaskStatus };
        const db = getLocalDb();
        const row = db.getFirstSync<{ status: string; vector_clock_json: string }>(
          "SELECT status, vector_clock_json FROM tasks WHERE id = ?", [taskId]
        );
        if (!row) break;
        const localClock: VectorClock = JSON.parse(row.vector_clock_json || "{}");
        const localOpId = getMetaValue(`lastOpForTask:${taskId}`) ?? "";
        const resolution = resolveTaskStatusConflict(
          { status: row.status as TaskStatus, clock: localClock, operationId: localOpId },
          { status: newStatus, clock: op.vectorClock, operationId: op.operationId }
        );
        if (resolution.winner === "remote" || resolution.winner === "merged") {
          const appliedStatus = resolution.winner === "merged" ? resolution.mergedStatus : newStatus;
          const mergedClock = mergeClock(localClock, op.vectorClock);
          updateTaskStatus(taskId, appliedStatus, op.clientTimestamp, JSON.stringify(mergedClock));
        }
        break;
      }
      case "SESSION_STARTED": {
        const { sessionId, durationSeconds, startedAt } = op.payload as any;
        insertSession({ id: sessionId, durationSeconds, startedAt, endedAt: null, outcome: null, failureReason: null, coinsAwarded: 0, minutesLogged: 0 });
        break;
      }
      case "SESSION_ENDED": {
        const { sessionId, outcome, failureReason, endedAt, durationSeconds } = op.payload as any;
        const db = getLocalDb();
        const existing = db.getFirstSync<{ outcome: string | null }>(
          "SELECT outcome FROM focus_sessions WHERE id = ?", [sessionId]
        );
        if (!existing || existing.outcome !== null) break;
        const mins = outcome === "success" ? Math.floor((durationSeconds ?? 0) / 60) : 0;
        const coins = outcome === "success" ? COINS_PER_SESSION : 0;
        endSession(sessionId, outcome, failureReason ?? null, endedAt, coins, mins);
        break;
      }
    }
  } catch (err) {
    console.warn(`[sync] failed to apply remote op ${op.operationId}:`, err);
  }
}

export function applySuccessRewardsLocally(endedAt: string, durationSeconds: number): void {
  const db = getLocalDb();
  const profile = getUserProfile();
  const today = endedAt.slice(0, 10);
  const yesterday = previousDay(today);
  const minutesLogged = Math.floor(durationSeconds / 60);

  const newStreak =
    profile.lastActiveDate === yesterday
      ? profile.focusStreak + 1
      : profile.lastActiveDate === today
      ? profile.focusStreak
      : 1;

  const newDailyMinutes =
    profile.lastActiveDate === today
      ? profile.dailyFocusMinutes + minutesLogged
      : minutesLogged;

  db.runSync(
    "UPDATE user_profile SET total_coins = total_coins + ?, daily_focus_minutes = ?, focus_streak = ?, last_active_date = ? WHERE id = 'student_001'",
    [COINS_PER_SESSION, newDailyMinutes, newStreak, today]
  );
}

function previousDay(dateStr: string): string {
  const d = new Date(dateStr);
  d.setDate(d.getDate() - 1);
  return d.toISOString().slice(0, 10);
}
