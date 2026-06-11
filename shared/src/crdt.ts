import type { VectorClock, SyncOperation, TaskStatus } from "./types";

export function incrementClock(clock: VectorClock, deviceId: string): VectorClock {
  return { ...clock, [deviceId]: (clock[deviceId] ?? 0) + 1 };
}

export function mergeClock(a: VectorClock, b: VectorClock): VectorClock {
  const result: VectorClock = { ...a };
  for (const [device, time] of Object.entries(b)) {
    result[device] = Math.max(result[device] ?? 0, time);
  }
  return result;
}

export type CausalRelation = "before" | "after" | "concurrent" | "equal";

export function compareClocks(a: VectorClock, b: VectorClock): CausalRelation {
  const devices = new Set([...Object.keys(a), ...Object.keys(b)]);
  let aLessOrEqual = true;
  let bLessOrEqual = true;

  for (const device of devices) {
    const ta = a[device] ?? 0;
    const tb = b[device] ?? 0;
    if (ta > tb) aLessOrEqual = false;
    if (tb > ta) bLessOrEqual = false;
  }

  if (aLessOrEqual && bLessOrEqual) return "equal";
  if (aLessOrEqual) return "before";
  if (bLessOrEqual) return "after";
  return "concurrent";
}

const STATUS_PRIORITY: Record<TaskStatus, number> = {
  not_started: 0,
  in_progress: 1,
  done: 2,
};

export type ConflictResolutionResult =
  | { winner: "local" }
  | { winner: "remote" }
  | { winner: "merged"; mergedStatus: TaskStatus };

export function resolveTaskStatusConflict(
  local: { status: TaskStatus; clock: VectorClock; operationId: string },
  remote: { status: TaskStatus; clock: VectorClock; operationId: string }
): ConflictResolutionResult {
  const relation = compareClocks(local.clock, remote.clock);

  if (relation === "before") return { winner: "remote" };
  if (relation === "after") return { winner: "local" };
  if (relation === "equal") return { winner: "local" };

  const localPriority = STATUS_PRIORITY[local.status];
  const remotePriority = STATUS_PRIORITY[remote.status];

  if (localPriority > remotePriority) return { winner: "local" };
  if (remotePriority > localPriority) return { winner: "remote" };
  if (local.status === remote.status) return { winner: "local" };

  return { winner: local.operationId < remote.operationId ? "local" : "remote" };
}

export function topologicalSort(operations: SyncOperation[]): SyncOperation[] {
  return [...operations].sort((a, b) => {
    const relation = compareClocks(a.vectorClock, b.vectorClock);
    if (relation === "before") return -1;
    if (relation === "after") return 1;
    return a.operationId < b.operationId ? -1 : 1;
  });
}
