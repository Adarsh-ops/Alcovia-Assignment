export type TaskStatus = "not_started" | "in_progress" | "done";
export type SessionOutcome = "success" | "failed";
export type FailureReason = "user_abandoned" | "app_backgrounded" | "grace_period_exceeded";

export interface UserProfile {
  id: string;
  focusStreak: number;
  totalCoins: number;
  dailyFocusMinutes: number;
  lastActiveDate: string;
}

export interface Subject {
  id: string;
  title: string;
  colorHex: string;
  createdAt: string;
  deletedAt: string | null;
}

export interface Chapter {
  id: string;
  subjectId: string;
  title: string;
  orderIndex: number;
  createdAt: string;
  deletedAt: string | null;
}

export interface Task {
  id: string;
  chapterId: string;
  title: string;
  status: TaskStatus;
  orderIndex: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface FocusSession {
  id: string;
  durationSeconds: number;
  startedAt: string;
  endedAt: string | null;
  outcome: SessionOutcome | null;
  failureReason: FailureReason | null;
  coinsAwarded: number;
  minutesLogged: number;
}

export type VectorClock = Record<string, number>;

export type OperationType =
  | "TASK_STATUS_CHANGED"
  | "TASK_CREATED"
  | "TASK_DELETED"
  | "CHAPTER_CREATED"
  | "CHAPTER_DELETED"
  | "SUBJECT_CREATED"
  | "SUBJECT_DELETED"
  | "SESSION_STARTED"
  | "SESSION_ENDED";

export interface SyncOperation {
  operationId: string;
  deviceId: string;
  sequenceNumber: number;
  type: OperationType;
  payload: Record<string, unknown>;
  vectorClock: VectorClock;
  clientTimestamp: string;
}

export interface SyncBatch {
  deviceId: string;
  operations: SyncOperation[];
  lastKnownServerSequence: number;
}

export interface SyncResponse {
  accepted: string[];
  rejected: Array<{ operationId: string; reason: string }>;
  remoteOperations: SyncOperation[];
  serverSequence: number;
}

export interface ChapterProgress {
  chapterId: string;
  total: number;
  completed: number;
  percentage: number;
}

export interface SubjectProgress {
  subjectId: string;
  totalTasks: number;
  completedTasks: number;
  percentage: number;
  chapters: ChapterProgress[];
}

export interface SessionConfirmedEvent {
  sessionId: string;
  coinsAwarded: number;
  newStreak: number;
  minutesLogged: number;
  idempotencyKey: string;
}
