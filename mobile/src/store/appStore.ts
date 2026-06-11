import { create } from "zustand";
import { v4 as uuidv4 } from "uuid";
import type { Subject, Chapter, Task, FocusSession, UserProfile, TaskStatus } from "@shared/types";
import {
  getUserProfile, getAllSubjects, getChaptersForSubject, getTasksForChapter,
  getRecentSessions, insertSubject, insertChapter, insertTask,
  softDeleteSubject, softDeleteChapter, softDeleteTask,
  updateTaskStatus, insertSession, endSession,
  enqueueOperation, getOutboxCount, getTaskVectorClock, setMetaValue,
} from "../db/localDb";
import {
  buildOperation, applySuccessRewardsLocally, runSync,
  reconcileServerProfile, getOrCreateDeviceId,
} from "../sync/syncEngine";
import { COINS_PER_SESSION, GRACE_PERIOD_SECONDS } from "@shared/constants";

interface ActiveSession {
  id: string;
  durationSeconds: number;
  startedAt: number;
  timerHandle: ReturnType<typeof setInterval> | null;
  elapsed: number;
  gracePeriodActive: boolean;
  gracePeriodHandle: ReturnType<typeof setTimeout> | null;
}

interface AppState {
  deviceId: string;
  isOnline: boolean;
  isSyncing: boolean;
  lastSyncAt: string | null;
  outboxCount: number;
  syncError: string | null;
  userProfile: UserProfile | null;
  subjects: Subject[];
  chapters: Record<string, Chapter[]>;
  tasks: Record<string, Task[]>;
  recentSessions: FocusSession[];
  activeSession: ActiveSession | null;

  loadAll: () => void;
  setOnline: (online: boolean) => void;
  triggerSync: () => Promise<void>;
  createSubject: (title: string, colorHex: string) => void;
  deleteSubject: (id: string) => void;
  createChapter: (subjectId: string, title: string) => void;
  deleteChapter: (id: string) => void;
  createTask: (chapterId: string, title: string) => void;
  deleteTask: (id: string) => void;
  setTaskStatus: (taskId: string, status: TaskStatus) => void;
  startSession: (durationSeconds: number) => void;
  completeSession: () => void;
  abandonSession: (reason: "user_abandoned" | "app_backgrounded" | "grace_period_exceeded") => void;
  tickSession: () => void;
  enterGracePeriod: () => void;
  exitGracePeriod: () => void;
}

export const useAppStore = create<AppState>((set, get) => ({
  deviceId: "",
  isOnline: true,
  isSyncing: false,
  lastSyncAt: null,
  outboxCount: 0,
  syncError: null,
  userProfile: null,
  subjects: [],
  chapters: {},
  tasks: {},
  recentSessions: [],
  activeSession: null,

  loadAll: () => {
    const deviceId = getOrCreateDeviceId();
    const userProfile = getUserProfile();
    const subjects = getAllSubjects();
    const chapters: Record<string, Chapter[]> = {};
    const tasks: Record<string, Task[]> = {};
    for (const subject of subjects) {
      const subjectChapters = getChaptersForSubject(subject.id);
      chapters[subject.id] = subjectChapters;
      for (const chapter of subjectChapters) {
        tasks[chapter.id] = getTasksForChapter(chapter.id);
      }
    }
    set({ deviceId, userProfile, subjects, chapters, tasks, recentSessions: getRecentSessions(), outboxCount: getOutboxCount() });
  },

  setOnline: (online) => {
    set({ isOnline: online });
    if (online) get().triggerSync();
  },

  triggerSync: async () => {
    if (!get().isOnline || get().isSyncing) return;
    set({ isSyncing: true, syncError: null });
    try {
      const result = await runSync();
      if (result && (result.synced > 0 || result.received > 0)) {
        await reconcileServerProfile();
      }
      get().loadAll();
      set({ lastSyncAt: new Date().toISOString() });
    } catch (err) {
      set({ syncError: (err as Error).message });
    } finally {
      set({ isSyncing: false });
    }
  },

  createSubject: (title, colorHex) => {
    const subject: Subject = { id: uuidv4(), title, colorHex, createdAt: new Date().toISOString(), deletedAt: null };
    insertSubject(subject);
    enqueueOperation(buildOperation("SUBJECT_CREATED", { subjectId: subject.id, title, colorHex, createdAt: subject.createdAt }));
    set((s) => ({ subjects: [...s.subjects, subject], chapters: { ...s.chapters, [subject.id]: [] }, outboxCount: s.outboxCount + 1 }));
    get().triggerSync();
  },

  deleteSubject: (id) => {
    const deletedAt = new Date().toISOString();
    softDeleteSubject(id, deletedAt);
    enqueueOperation(buildOperation("SUBJECT_DELETED", { subjectId: id, deletedAt }));
    set((s) => ({ subjects: s.subjects.filter((x) => x.id !== id), outboxCount: s.outboxCount + 1 }));
    get().triggerSync();
  },

  createChapter: (subjectId, title) => {
    const orderIndex = get().chapters[subjectId]?.length ?? 0;
    const chapter: Chapter = { id: uuidv4(), subjectId, title, orderIndex, createdAt: new Date().toISOString(), deletedAt: null };
    insertChapter(chapter);
    enqueueOperation(buildOperation("CHAPTER_CREATED", { chapterId: chapter.id, subjectId, title, orderIndex, createdAt: chapter.createdAt }));
    set((s) => ({
      chapters: { ...s.chapters, [subjectId]: [...(s.chapters[subjectId] ?? []), chapter] },
      tasks: { ...s.tasks, [chapter.id]: [] },
      outboxCount: s.outboxCount + 1,
    }));
    get().triggerSync();
  },

  deleteChapter: (id) => {
    const deletedAt = new Date().toISOString();
    softDeleteChapter(id, deletedAt);
    enqueueOperation(buildOperation("CHAPTER_DELETED", { chapterId: id, deletedAt }));
    set((s) => {
      const chapters = { ...s.chapters };
      for (const sid of Object.keys(chapters)) chapters[sid] = chapters[sid].filter((c) => c.id !== id);
      return { chapters, outboxCount: s.outboxCount + 1 };
    });
    get().triggerSync();
  },

  createTask: (chapterId, title) => {
    const orderIndex = get().tasks[chapterId]?.length ?? 0;
    const now = new Date().toISOString();
    const task: Task = { id: uuidv4(), chapterId, title, status: "not_started", orderIndex, createdAt: now, updatedAt: now, deletedAt: null };
    insertTask(task);
    enqueueOperation(buildOperation("TASK_CREATED", { taskId: task.id, chapterId, title, status: "not_started", orderIndex, createdAt: now }));
    set((s) => ({
      tasks: { ...s.tasks, [chapterId]: [...(s.tasks[chapterId] ?? []), task] },
      outboxCount: s.outboxCount + 1,
    }));
    get().triggerSync();
  },

  deleteTask: (id) => {
    const deletedAt = new Date().toISOString();
    softDeleteTask(id, deletedAt);
    enqueueOperation(buildOperation("TASK_DELETED", { taskId: id, deletedAt }));
    set((s) => {
      const tasks = { ...s.tasks };
      for (const cid of Object.keys(tasks)) tasks[cid] = tasks[cid].filter((t) => t.id !== id);
      return { tasks, outboxCount: s.outboxCount + 1 };
    });
    get().triggerSync();
  },

  setTaskStatus: (taskId, status) => {
    const now = new Date().toISOString();
    const op = buildOperation("TASK_STATUS_CHANGED", { taskId, newStatus: status });
    updateTaskStatus(taskId, status, now, JSON.stringify(op.vectorClock));
    setMetaValue(`lastOpForTask:${taskId}`, op.operationId);
    enqueueOperation(op);
    set((s) => {
      const tasks = { ...s.tasks };
      for (const cid of Object.keys(tasks)) {
        tasks[cid] = tasks[cid].map((t) => t.id === taskId ? { ...t, status, updatedAt: now } : t);
      }
      return { tasks, outboxCount: s.outboxCount + 1 };
    });
    get().triggerSync();
  },

  startSession: (durationSeconds) => {
    const session: FocusSession = {
      id: uuidv4(), durationSeconds, startedAt: new Date().toISOString(),
      endedAt: null, outcome: null, failureReason: null, coinsAwarded: 0, minutesLogged: 0,
    };
    insertSession(session);
    enqueueOperation(buildOperation("SESSION_STARTED", { sessionId: session.id, durationSeconds, startedAt: session.startedAt }));
    const timerHandle = setInterval(() => get().tickSession(), 1000);
    set((s) => ({
      activeSession: { id: session.id, durationSeconds, startedAt: Date.now(), timerHandle, elapsed: 0, gracePeriodActive: false, gracePeriodHandle: null },
      outboxCount: s.outboxCount + 1,
    }));
    get().triggerSync();
  },

  tickSession: () => {
    set((s) => {
      if (!s.activeSession) return s;
      const elapsed = s.activeSession.elapsed + 1;
      if (elapsed >= s.activeSession.durationSeconds && !s.activeSession.gracePeriodActive) {
        clearInterval(s.activeSession.timerHandle!);
        return { ...s, activeSession: { ...s.activeSession, elapsed, timerHandle: null } };
      }
      return { ...s, activeSession: { ...s.activeSession, elapsed } };
    });
    const { activeSession } = get();
    if (activeSession && activeSession.elapsed >= activeSession.durationSeconds && !activeSession.gracePeriodActive) {
      get().completeSession();
    }
  },

  completeSession: () => {
    const { activeSession } = get();
    if (!activeSession) return;
    if (activeSession.timerHandle) clearInterval(activeSession.timerHandle);
    if (activeSession.gracePeriodHandle) clearTimeout(activeSession.gracePeriodHandle);
    const endedAt = new Date().toISOString();
    const minutesLogged = Math.floor(activeSession.durationSeconds / 60);
    endSession(activeSession.id, "success", null, endedAt, COINS_PER_SESSION, minutesLogged);
    applySuccessRewardsLocally(endedAt, activeSession.durationSeconds);
    enqueueOperation(buildOperation("SESSION_ENDED", { sessionId: activeSession.id, outcome: "success", endedAt, durationSeconds: activeSession.durationSeconds }));
    set((s) => ({ activeSession: null, userProfile: getUserProfile(), recentSessions: getRecentSessions(), outboxCount: s.outboxCount + 1 }));
    get().triggerSync();
  },

  abandonSession: (reason) => {
    const { activeSession } = get();
    if (!activeSession) return;
    if (activeSession.timerHandle) clearInterval(activeSession.timerHandle);
    if (activeSession.gracePeriodHandle) clearTimeout(activeSession.gracePeriodHandle);
    const endedAt = new Date().toISOString();
    endSession(activeSession.id, "failed", reason, endedAt, 0, 0);
    enqueueOperation(buildOperation("SESSION_ENDED", { sessionId: activeSession.id, outcome: "failed", failureReason: reason, endedAt }));
    set((s) => ({ activeSession: null, recentSessions: getRecentSessions(), outboxCount: s.outboxCount + 1 }));
    get().triggerSync();
  },

  enterGracePeriod: () => {
    const { activeSession } = get();
    if (!activeSession || activeSession.gracePeriodActive) return;
    const gracePeriodHandle = setTimeout(() => get().abandonSession("grace_period_exceeded"), GRACE_PERIOD_SECONDS * 1000);
    set((s) => ({ activeSession: s.activeSession ? { ...s.activeSession, gracePeriodActive: true, gracePeriodHandle } : null }));
  },

  exitGracePeriod: () => {
    const { activeSession } = get();
    if (!activeSession || !activeSession.gracePeriodActive) return;
    if (activeSession.gracePeriodHandle) clearTimeout(activeSession.gracePeriodHandle);
    set((s) => ({ activeSession: s.activeSession ? { ...s.activeSession, gracePeriodActive: false, gracePeriodHandle: null } : null }));
  },
}));

export function computeSubjectProgress(
  subjects: Subject[],
  chapters: Record<string, Chapter[]>,
  tasks: Record<string, Task[]>
) {
  return subjects.map((subject) => {
    const subjectChapters = chapters[subject.id] ?? [];
    let totalTasks = 0;
    let completedTasks = 0;
    const chapterProgress = subjectChapters.map((chapter) => {
      const chapterTasks = tasks[chapter.id] ?? [];
      const total = chapterTasks.length;
      const completed = chapterTasks.filter((t) => t.status === "done").length;
      totalTasks += total;
      completedTasks += completed;
      return { chapterId: chapter.id, total, completed, percentage: total === 0 ? 0 : Math.round((completed / total) * 100) };
    });
    return {
      subjectId: subject.id, totalTasks, completedTasks,
      percentage: totalTasks === 0 ? 0 : Math.round((completedTasks / totalTasks) * 100),
      chapters: chapterProgress,
    };
  });
}
