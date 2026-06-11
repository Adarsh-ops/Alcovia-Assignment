import React, { useState } from "react";
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, TextInput, Modal, Alert,
} from "react-native";
import { useRouter } from "expo-router";
import { useAppStore, computeSubjectProgress } from "../../src/store/appStore";
import type { Subject } from "@shared/types";

const COLORS = ["#7C6FFF", "#FF6B6B", "#4CAF82", "#FFB74D", "#64B5F6", "#F06292"];

export default function SyllabusScreen() {
  const router = useRouter();
  const subjects = useAppStore((s) => s.subjects);
  const chapters = useAppStore((s) => s.chapters);
  const tasks = useAppStore((s) => s.tasks);
  const createSubject = useAppStore((s) => s.createSubject);
  const deleteSubject = useAppStore((s) => s.deleteSubject);

  const [showAdd, setShowAdd] = useState(false);
  const [title, setTitle] = useState("");
  const [selectedColor, setSelectedColor] = useState(COLORS[0]);

  const progress = computeSubjectProgress(subjects, chapters, tasks);

  function handleAdd() {
    if (!title.trim()) return;
    createSubject(title.trim(), selectedColor);
    setTitle("");
    setSelectedColor(COLORS[0]);
    setShowAdd(false);
  }

  function handleDelete(s: Subject) {
    Alert.alert("Delete Subject", `Delete "${s.title}" and all its chapters?`, [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => deleteSubject(s.id) },
    ]);
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {subjects.length === 0 ? (
        <View style={styles.emptyState}>
          <Text style={styles.emptyIcon}>📚</Text>
          <Text style={styles.emptyTitle}>No subjects yet</Text>
          <Text style={styles.emptyBody}>Add a subject to start tracking your syllabus.</Text>
        </View>
      ) : (
        subjects.map((subject) => {
          const p = progress.find((x) => x.subjectId === subject.id);
          return (
            <TouchableOpacity
              key={subject.id}
              style={styles.subjectCard}
              onPress={() => router.push(`/subject/${subject.id}`)}
              onLongPress={() => handleDelete(subject)}
            >
              <View style={[styles.subjectAccent, { backgroundColor: subject.colorHex }]} />
              <View style={styles.subjectBody}>
                <View style={styles.subjectHeader}>
                  <Text style={styles.subjectTitle}>{subject.title}</Text>
                  <Text style={styles.subjectPercent}>{p?.percentage ?? 0}%</Text>
                </View>
                <View style={styles.progressTrack}>
                  <View
                    style={[
                      styles.progressFill,
                      { width: `${p?.percentage ?? 0}%`, backgroundColor: subject.colorHex },
                    ]}
                  />
                </View>
                <Text style={styles.subjectMeta}>
                  {p?.completedTasks ?? 0}/{p?.totalTasks ?? 0} tasks · {(chapters[subject.id] ?? []).length} chapters
                </Text>
              </View>
            </TouchableOpacity>
          );
        })
      )}

      <TouchableOpacity style={styles.addButton} onPress={() => setShowAdd(true)}>
        <Text style={styles.addButtonText}>+ Add Subject</Text>
      </TouchableOpacity>

      <Modal visible={showAdd} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <Text style={styles.modalTitle}>New Subject</Text>
            <TextInput
              style={styles.input}
              placeholder="Subject name (e.g. Mathematics)"
              placeholderTextColor="#3A3A50"
              value={title}
              onChangeText={setTitle}
              autoFocus
            />
            <Text style={styles.colorLabel}>Color</Text>
            <View style={styles.colorRow}>
              {COLORS.map((c) => (
                <TouchableOpacity
                  key={c}
                  style={[styles.colorDot, { backgroundColor: c }, selectedColor === c && styles.colorDotActive]}
                  onPress={() => setSelectedColor(c)}
                />
              ))}
            </View>
            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.cancelButton} onPress={() => setShowAdd(false)}>
                <Text style={styles.cancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.confirmButton} onPress={handleAdd}>
                <Text style={styles.confirmText}>Add</Text>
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
  emptyState: { alignItems: "center", paddingVertical: 60 },
  emptyIcon: { fontSize: 48, marginBottom: 12 },
  emptyTitle: { color: "#E8E8F0", fontSize: 18, fontWeight: "700", marginBottom: 8 },
  emptyBody: { color: "#555570", fontSize: 14, textAlign: "center" },
  subjectCard: {
    flexDirection: "row", backgroundColor: "#16161E", borderRadius: 14,
    overflow: "hidden", marginBottom: 12, borderWidth: 1, borderColor: "#2A2A35",
  },
  subjectAccent: { width: 4 },
  subjectBody: { flex: 1, padding: 14 },
  subjectHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 10 },
  subjectTitle: { color: "#E8E8F0", fontSize: 16, fontWeight: "700" },
  subjectPercent: { color: "#7C6FFF", fontSize: 14, fontWeight: "700" },
  progressTrack: { height: 4, backgroundColor: "#2A2A35", borderRadius: 2, marginBottom: 8 },
  progressFill: { height: 4, borderRadius: 2 },
  subjectMeta: { color: "#555570", fontSize: 12 },
  addButton: {
    borderWidth: 1, borderColor: "#2A2A35", borderStyle: "dashed",
    borderRadius: 14, padding: 16, alignItems: "center", marginTop: 8,
  },
  addButtonText: { color: "#555570", fontSize: 14, fontWeight: "600" },
  modalOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.75)", justifyContent: "flex-end" },
  modalSheet: {
    backgroundColor: "#16161E", borderTopLeftRadius: 20, borderTopRightRadius: 20,
    padding: 24, borderWidth: 1, borderColor: "#2A2A35",
  },
  modalTitle: { fontSize: 18, fontWeight: "700", color: "#E8E8F0", marginBottom: 16 },
  input: {
    backgroundColor: "#0F0F14", borderWidth: 1, borderColor: "#2A2A35",
    borderRadius: 10, padding: 12, fontSize: 15, color: "#E8E8F0", marginBottom: 16,
  },
  colorLabel: { color: "#555570", fontSize: 12, fontWeight: "600", marginBottom: 8 },
  colorRow: { flexDirection: "row", gap: 10, marginBottom: 20 },
  colorDot: { width: 28, height: 28, borderRadius: 14 },
  colorDotActive: { borderWidth: 2, borderColor: "#fff" },
  modalActions: { flexDirection: "row", gap: 12 },
  cancelButton: { flex: 1, padding: 14, borderRadius: 10, backgroundColor: "#0F0F14", alignItems: "center" },
  cancelText: { color: "#555570", fontSize: 15 },
  confirmButton: { flex: 1, padding: 14, borderRadius: 10, backgroundColor: "#7C6FFF", alignItems: "center" },
  confirmText: { color: "#fff", fontSize: 15, fontWeight: "700" },
});
