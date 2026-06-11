import React, { useState } from "react";
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, TextInput,
  Modal, Alert,
} from "react-native";
import { useLocalSearchParams } from "expo-router";
import { useAppStore } from "../../src/store/appStore";
import type { TaskStatus } from "@shared/types";

const STATUS_LABELS: Record<TaskStatus, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  done: "Done",
};

const STATUS_COLORS: Record<TaskStatus, string> = {
  not_started: "#3A3A50",
  in_progress: "#FFB74D",
  done: "#4CAF82",
};

const STATUS_CYCLE: TaskStatus[] = ["not_started", "in_progress", "done"];

function nextStatus(current: TaskStatus): TaskStatus {
  const idx = STATUS_CYCLE.indexOf(current);
  return STATUS_CYCLE[(idx + 1) % STATUS_CYCLE.length];
}

export default function SubjectScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const subjects = useAppStore((s) => s.subjects);
  const chapters = useAppStore((s) => s.chapters);
  const tasks = useAppStore((s) => s.tasks);
  const createChapter = useAppStore((s) => s.createChapter);
  const deleteChapter = useAppStore((s) => s.deleteChapter);
  const createTask = useAppStore((s) => s.createTask);
  const deleteTask = useAppStore((s) => s.deleteTask);
  const setTaskStatus = useAppStore((s) => s.setTaskStatus);

  const subject = subjects.find((s) => s.id === id);
  const subjectChapters = chapters[id ?? ""] ?? [];

  const [showAddChapter, setShowAddChapter] = useState(false);
  const [chapterTitle, setChapterTitle] = useState("");
  const [expandedChapters, setExpandedChapters] = useState<Record<string, boolean>>({});
  const [addingTaskFor, setAddingTaskFor] = useState<string | null>(null);
  const [taskTitle, setTaskTitle] = useState("");

  if (!subject) {
    return (
      <View style={styles.center}>
        <Text style={styles.errorText}>Subject not found</Text>
      </View>
    );
  }

  function handleAddChapter() {
    if (!chapterTitle.trim()) return;
    createChapter(id!, chapterTitle.trim());
    setChapterTitle("");
    setShowAddChapter(false);
  }

  function handleAddTask(chapterId: string) {
    if (!taskTitle.trim()) return;
    createTask(chapterId, taskTitle.trim());
    setTaskTitle("");
    setAddingTaskFor(null);
  }

  function toggleChapter(chapterId: string) {
    setExpandedChapters((prev) => ({ ...prev, [chapterId]: !prev[chapterId] }));
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={[styles.subjectBanner, { borderLeftColor: subject.colorHex }]}>
        <Text style={styles.subjectName}>{subject.title}</Text>
        <Text style={styles.subjectMeta}>{subjectChapters.length} chapters</Text>
      </View>

      {subjectChapters.map((chapter) => {
        const chapterTasks = tasks[chapter.id] ?? [];
        const done = chapterTasks.filter((t) => t.status === "done").length;
        const pct = chapterTasks.length === 0 ? 0 : Math.round((done / chapterTasks.length) * 100);
        const expanded = expandedChapters[chapter.id] ?? true;

        return (
          <View key={chapter.id} style={styles.chapterCard}>
            <TouchableOpacity
              style={styles.chapterHeader}
              onPress={() => toggleChapter(chapter.id)}
              onLongPress={() =>
                Alert.alert("Delete Chapter", `Delete "${chapter.title}"?`, [
                  { text: "Cancel", style: "cancel" },
                  { text: "Delete", style: "destructive", onPress: () => deleteChapter(chapter.id) },
                ])
              }
            >
              <View style={styles.chapterHeaderLeft}>
                <Text style={styles.chapterToggle}>{expanded ? "▾" : "▸"}</Text>
                <Text style={styles.chapterTitle}>{chapter.title}</Text>
              </View>
              <Text style={[styles.chapterPct, { color: subject.colorHex }]}>{pct}%</Text>
            </TouchableOpacity>

            <View style={styles.chapterProgress}>
              <View
                style={[styles.chapterProgressFill, { width: `${pct}%`, backgroundColor: subject.colorHex }]}
              />
            </View>

            {expanded && (
              <View style={styles.taskList}>
                {chapterTasks.map((task) => (
                  <TouchableOpacity
                    key={task.id}
                    style={styles.taskRow}
                    onPress={() => setTaskStatus(task.id, nextStatus(task.status))}
                    onLongPress={() =>
                      Alert.alert("Delete Task", `Delete "${task.title}"?`, [
                        { text: "Cancel", style: "cancel" },
                        { text: "Delete", style: "destructive", onPress: () => deleteTask(task.id) },
                      ])
                    }
                  >
                    <View style={[styles.statusDot, { backgroundColor: STATUS_COLORS[task.status] }]} />
                    <View style={styles.taskBody}>
                      <Text style={[styles.taskTitle, task.status === "done" && styles.taskDone]}>
                        {task.title}
                      </Text>
                      <Text style={styles.taskStatus}>{STATUS_LABELS[task.status]}</Text>
                    </View>
                  </TouchableOpacity>
                ))}

                {addingTaskFor === chapter.id ? (
                  <View style={styles.addTaskRow}>
                    <TextInput
                      style={styles.taskInput}
                      placeholder="Task name"
                      placeholderTextColor="#3A3A50"
                      value={taskTitle}
                      onChangeText={setTaskTitle}
                      autoFocus
                    />
                    <TouchableOpacity style={styles.addSmallBtn} onPress={() => handleAddTask(chapter.id)}>
                      <Text style={styles.addSmallText}>Add</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.cancelSmallBtn} onPress={() => setAddingTaskFor(null)}>
                      <Text style={styles.cancelSmallText}>✕</Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <TouchableOpacity
                    style={styles.addTaskButton}
                    onPress={() => {
                      setAddingTaskFor(chapter.id);
                      setTaskTitle("");
                    }}
                  >
                    <Text style={styles.addTaskText}>+ Add task</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}
          </View>
        );
      })}

      <TouchableOpacity style={styles.addChapterButton} onPress={() => setShowAddChapter(true)}>
        <Text style={styles.addChapterText}>+ Add Chapter</Text>
      </TouchableOpacity>

      <Modal visible={showAddChapter} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <Text style={styles.modalTitle}>New Chapter</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="Chapter name"
              placeholderTextColor="#3A3A50"
              value={chapterTitle}
              onChangeText={setChapterTitle}
              autoFocus
            />
            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.cancelButton} onPress={() => setShowAddChapter(false)}>
                <Text style={styles.cancelButtonText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.confirmButton} onPress={handleAddChapter}>
                <Text style={styles.confirmButtonText}>Add</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#0F0F14" },
  content: { padding: 16, paddingBottom: 40 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  errorText: { color: "#CF4A4A", fontSize: 16 },
  subjectBanner: {
    backgroundColor: "#16161E", borderRadius: 12, padding: 16, marginBottom: 20,
    borderLeftWidth: 4, borderWidth: 1, borderColor: "#2A2A35",
  },
  subjectName: { color: "#E8E8F0", fontSize: 20, fontWeight: "700" },
  subjectMeta: { color: "#555570", fontSize: 12, marginTop: 4 },
  chapterCard: {
    backgroundColor: "#16161E", borderRadius: 12, marginBottom: 12,
    borderWidth: 1, borderColor: "#2A2A35", overflow: "hidden",
  },
  chapterHeader: {
    flexDirection: "row", justifyContent: "space-between", alignItems: "center",
    padding: 14,
  },
  chapterHeaderLeft: { flexDirection: "row", alignItems: "center", gap: 8, flex: 1 },
  chapterToggle: { color: "#555570", fontSize: 12 },
  chapterTitle: { color: "#E8E8F0", fontSize: 15, fontWeight: "600", flex: 1 },
  chapterPct: { fontSize: 13, fontWeight: "700" },
  chapterProgress: { height: 2, backgroundColor: "#2A2A35", marginHorizontal: 14 },
  chapterProgressFill: { height: 2 },
  taskList: { paddingHorizontal: 14, paddingTop: 10, paddingBottom: 6 },
  taskRow: {
    flexDirection: "row", alignItems: "center", paddingVertical: 10,
    borderTopWidth: 1, borderTopColor: "#1E1E28", gap: 12,
  },
  statusDot: { width: 8, height: 8, borderRadius: 4, flexShrink: 0 },
  taskBody: { flex: 1 },
  taskTitle: { color: "#C8C8D8", fontSize: 14 },
  taskDone: { color: "#555570", textDecorationLine: "line-through" },
  taskStatus: { color: "#3A3A50", fontSize: 11, marginTop: 2 },
  addTaskRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 8 },
  taskInput: {
    flex: 1, backgroundColor: "#0F0F14", borderWidth: 1, borderColor: "#2A2A35",
    borderRadius: 8, padding: 8, fontSize: 13, color: "#E8E8F0",
  },
  addSmallBtn: { backgroundColor: "#7C6FFF", borderRadius: 6, paddingHorizontal: 12, paddingVertical: 8 },
  addSmallText: { color: "#fff", fontSize: 13, fontWeight: "600" },
  cancelSmallBtn: { paddingHorizontal: 8, paddingVertical: 8 },
  cancelSmallText: { color: "#555570", fontSize: 14 },
  addTaskButton: { paddingVertical: 10 },
  addTaskText: { color: "#555570", fontSize: 13 },
  addChapterButton: {
    borderWidth: 1, borderColor: "#2A2A35", borderStyle: "dashed",
    borderRadius: 12, padding: 16, alignItems: "center", marginTop: 4,
  },
  addChapterText: { color: "#555570", fontSize: 14, fontWeight: "600" },
  modalOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.75)", justifyContent: "flex-end" },
  modalSheet: {
    backgroundColor: "#16161E", borderTopLeftRadius: 20, borderTopRightRadius: 20,
    padding: 24, borderWidth: 1, borderColor: "#2A2A35",
  },
  modalTitle: { fontSize: 18, fontWeight: "700", color: "#E8E8F0", marginBottom: 16 },
  modalInput: {
    backgroundColor: "#0F0F14", borderWidth: 1, borderColor: "#2A2A35",
    borderRadius: 10, padding: 12, fontSize: 15, color: "#E8E8F0", marginBottom: 20,
  },
  modalActions: { flexDirection: "row", gap: 12 },
  cancelButton: { flex: 1, padding: 14, borderRadius: 10, backgroundColor: "#0F0F14", alignItems: "center" },
  cancelButtonText: { color: "#555570", fontSize: 15 },
  confirmButton: { flex: 1, padding: 14, borderRadius: 10, backgroundColor: "#7C6FFF", alignItems: "center" },
  confirmButtonText: { color: "#fff", fontSize: 15, fontWeight: "700" },
});
