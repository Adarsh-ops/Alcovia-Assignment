import React, { useState } from "react";
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView, Modal, Pressable,
} from "react-native";
import { useRouter } from "expo-router";
import { useAppStore } from "../../src/store/appStore";

const DURATIONS = [
  { label: "25 min", seconds: 25 * 60 },
  { label: "30 min", seconds: 30 * 60 },
  { label: "45 min", seconds: 45 * 60 },
  { label: "60 min", seconds: 60 * 60 },
  { label: "90 min", seconds: 90 * 60 },
  { label: "2 hr", seconds: 120 * 60 },
];

function formatMinutes(mins: number): string {
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

export default function FocusScreen() {
  const router = useRouter();
  const [selectedDuration, setSelectedDuration] = useState(25 * 60);
  const [showModal, setShowModal] = useState(false);

  const userProfile = useAppStore((s) => s.userProfile);
  const recentSessions = useAppStore((s) => s.recentSessions);
  const startSession = useAppStore((s) => s.startSession);
  const isOnline = useAppStore((s) => s.isOnline);
  const isSyncing = useAppStore((s) => s.isSyncing);
  const outboxCount = useAppStore((s) => s.outboxCount);

  function handleStart() {
    startSession(selectedDuration);
    router.push("/session");
  }

  const successSessions = recentSessions.filter((s) => s.outcome === "success");
  const totalMinsToday = userProfile?.dailyFocusMinutes ?? 0;

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.syncBar}>
        <View style={[styles.dot, isOnline ? styles.dotOnline : styles.dotOffline]} />
        <Text style={styles.syncText}>
          {isOnline ? (isSyncing ? "Syncing…" : "Online") : "Offline"}
          {outboxCount > 0 ? ` · ${outboxCount} pending` : ""}
        </Text>
      </View>

      <View style={styles.statsRow}>
        <View style={styles.statCard}>
          <Text style={styles.statValue}>{userProfile?.focusStreak ?? 0}</Text>
          <Text style={styles.statLabel}>Day streak 🔥</Text>
        </View>
        <View style={styles.statCard}>
          <Text style={styles.statValue}>{userProfile?.totalCoins ?? 0}</Text>
          <Text style={styles.statLabel}>Coins 🪙</Text>
        </View>
        <View style={styles.statCard}>
          <Text style={styles.statValue}>{formatMinutes(totalMinsToday)}</Text>
          <Text style={styles.statLabel}>Today</Text>
        </View>
      </View>

      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Duration</Text>
      </View>

      <View style={styles.durationGrid}>
        {DURATIONS.map((d) => (
          <TouchableOpacity
            key={d.seconds}
            style={[styles.durationChip, selectedDuration === d.seconds && styles.durationChipActive]}
            onPress={() => setSelectedDuration(d.seconds)}
          >
            <Text style={[styles.durationText, selectedDuration === d.seconds && styles.durationTextActive]}>
              {d.label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <TouchableOpacity style={styles.startButton} onPress={handleStart}>
        <Text style={styles.startButtonText}>Start Focus Session</Text>
        <Text style={styles.startButtonSub}>
          {DURATIONS.find((d) => d.seconds === selectedDuration)?.label} · +50 🪙
        </Text>
      </TouchableOpacity>

      {recentSessions.length > 0 && (
        <>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Recent Sessions</Text>
          </View>
          {recentSessions.slice(0, 10).map((session) => (
            <View key={session.id} style={styles.sessionRow}>
              <View style={styles.sessionLeft}>
                <Text style={styles.sessionOutcome}>
                  {session.outcome === "success" ? "✓" : "✗"}
                </Text>
                <View>
                  <Text style={styles.sessionDuration}>
                    {formatMinutes(Math.floor(session.durationSeconds / 60))} session
                  </Text>
                  <Text style={styles.sessionTime}>
                    {session.startedAt ? new Date(session.startedAt).toLocaleString() : ""}
                  </Text>
                </View>
              </View>
              {session.outcome === "success" && (
                <Text style={styles.sessionCoins}>+{session.coinsAwarded} 🪙</Text>
              )}
              {session.outcome === "failed" && (
                <Text style={styles.sessionFailed}>{session.failureReason?.replace(/_/g, " ")}</Text>
              )}
            </View>
          ))}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#0F0F14" },
  content: { padding: 16, paddingBottom: 40 },
  syncBar: {
    flexDirection: "row", alignItems: "center", gap: 6,
    backgroundColor: "#16161E", borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8,
    marginBottom: 16, borderWidth: 1, borderColor: "#2A2A35",
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
  dotOnline: { backgroundColor: "#4CAF82" },
  dotOffline: { backgroundColor: "#CF4A4A" },
  syncText: { color: "#555570", fontSize: 12 },
  statsRow: { flexDirection: "row", gap: 10, marginBottom: 24 },
  statCard: {
    flex: 1, backgroundColor: "#16161E", borderRadius: 12, padding: 14,
    alignItems: "center", borderWidth: 1, borderColor: "#2A2A35",
  },
  statValue: { color: "#E8E8F0", fontSize: 24, fontWeight: "700" },
  statLabel: { color: "#555570", fontSize: 11, marginTop: 2 },
  sectionHeader: { marginBottom: 10, marginTop: 4 },
  sectionTitle: { color: "#E8E8F0", fontSize: 15, fontWeight: "700" },
  durationGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 24 },
  durationChip: {
    paddingHorizontal: 18, paddingVertical: 10, borderRadius: 8,
    backgroundColor: "#16161E", borderWidth: 1, borderColor: "#2A2A35",
  },
  durationChipActive: { backgroundColor: "#2A2550", borderColor: "#7C6FFF" },
  durationText: { color: "#555570", fontSize: 14, fontWeight: "600" },
  durationTextActive: { color: "#7C6FFF" },
  startButton: {
    backgroundColor: "#7C6FFF", borderRadius: 16, padding: 22,
    alignItems: "center", marginBottom: 28,
  },
  startButtonText: { color: "#fff", fontSize: 17, fontWeight: "700" },
  startButtonSub: { color: "rgba(255,255,255,0.6)", fontSize: 12, marginTop: 4 },
  sessionRow: {
    flexDirection: "row", justifyContent: "space-between", alignItems: "center",
    backgroundColor: "#16161E", borderRadius: 10, padding: 12, marginBottom: 8,
    borderWidth: 1, borderColor: "#2A2A35",
  },
  sessionLeft: { flexDirection: "row", gap: 12, alignItems: "center" },
  sessionOutcome: { fontSize: 18 },
  sessionDuration: { color: "#E8E8F0", fontSize: 13, fontWeight: "600" },
  sessionTime: { color: "#555570", fontSize: 11, marginTop: 2 },
  sessionCoins: { color: "#FFD700", fontSize: 13, fontWeight: "600" },
  sessionFailed: { color: "#CF4A4A", fontSize: 11 },
});
