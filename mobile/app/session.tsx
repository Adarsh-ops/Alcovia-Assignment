import React, { useEffect } from "react";
import { View, Text, StyleSheet, TouchableOpacity, Alert, Dimensions, AppState } from "react-native";
import { useRouter } from "expo-router";
import { useAppStore } from "../src/store/appStore";

const { width } = Dimensions.get("window");
const RING_SIZE = width * 0.7;

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export default function SessionScreen() {
  const router = useRouter();
  const activeSession = useAppStore((s) => s.activeSession);
  const completeSession = useAppStore((s) => s.completeSession);
  const abandonSession = useAppStore((s) => s.abandonSession);
  const enterGracePeriod = useAppStore((s) => s.enterGracePeriod);
  const exitGracePeriod = useAppStore((s) => s.exitGracePeriod);

  useEffect(() => {
    if (!activeSession) router.replace("/");
  }, [activeSession]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active") enterGracePeriod();
      else exitGracePeriod();
    });
    return () => sub.remove();
  }, [enterGracePeriod, exitGracePeriod]);

  if (!activeSession) return null;

  const { durationSeconds, elapsed, gracePeriodActive } = activeSession;
  const remaining = Math.max(0, durationSeconds - elapsed);
  const progress = elapsed / durationSeconds;
  const progressAngle = Math.min(progress * 360, 360);
  const complete = elapsed >= durationSeconds;

  function handleAbandon() {
    Alert.alert("Give up?", "This session will be marked as failed.", [
      { text: "Keep going", style: "cancel" },
      { text: "Give up", style: "destructive", onPress: () => { abandonSession("user_abandoned"); router.replace("/"); } },
    ]);
  }

  return (
    <View style={styles.container}>
      {gracePeriodActive && (
        <View style={styles.graceWarning}>
          <Text style={styles.graceText}>⚠ App in background — return within 5s or session fails</Text>
        </View>
      )}

      <View style={styles.ringContainer}>
        <View style={[styles.ring, styles.ringTrack]}>
          <View
            style={[
              styles.ringFill,
              {
                borderColor: complete ? "#4CAF82" : gracePeriodActive ? "#CF4A4A" : "#7C6FFF",
                transform: [{ rotate: `${progressAngle}deg` }],
              },
            ]}
          />
        </View>
        <View style={styles.ringCenter}>
          <Text style={[styles.timerText, complete && { color: "#4CAF82" }]}>
            {complete ? "Done!" : formatTime(remaining)}
          </Text>
          <Text style={styles.timerLabel}>
            {complete ? "Session complete" : gracePeriodActive ? "Grace period" : `of ${formatTime(durationSeconds)}`}
          </Text>
          <View style={styles.progressPill}>
            <Text style={styles.progressText}>{Math.round(progress * 100)}%</Text>
          </View>
        </View>
      </View>

      <View style={styles.actions}>
        {complete ? (
          <TouchableOpacity style={styles.completeButton} onPress={() => { completeSession(); router.replace("/"); }}>
            <Text style={styles.completeButtonText}>Collect Reward +50 🪙</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity style={styles.abandonButton} onPress={handleAbandon}>
            <Text style={styles.abandonButtonText}>Give Up</Text>
          </TouchableOpacity>
        )}
      </View>

      <View style={styles.infoRow}>
        <Text style={styles.infoText}>Session: {activeSession.id.slice(0, 8)}…</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#0F0F14", alignItems: "center", justifyContent: "center", padding: 24 },
  graceWarning: { position: "absolute", top: 60, left: 20, right: 20, backgroundColor: "#2A1A1A", borderWidth: 1, borderColor: "#CF4A4A", borderRadius: 10, padding: 12 },
  graceText: { color: "#CF4A4A", fontSize: 13, textAlign: "center" },
  ringContainer: { width: RING_SIZE, height: RING_SIZE, alignItems: "center", justifyContent: "center", marginBottom: 48 },
  ring: { position: "absolute", width: RING_SIZE, height: RING_SIZE, borderRadius: RING_SIZE / 2, borderWidth: 8 },
  ringTrack: { borderColor: "#1E1E28" },
  ringFill: { position: "absolute", width: RING_SIZE, height: RING_SIZE, borderRadius: RING_SIZE / 2, borderWidth: 8, borderTopColor: "transparent", borderRightColor: "transparent", borderBottomColor: "transparent" },
  ringCenter: { alignItems: "center", gap: 4 },
  timerText: { fontSize: 56, fontWeight: "200", color: "#E8E8F0", letterSpacing: -2 },
  timerLabel: { fontSize: 13, color: "#555570" },
  progressPill: { backgroundColor: "#1E1E28", paddingHorizontal: 12, paddingVertical: 4, borderRadius: 20, marginTop: 4 },
  progressText: { color: "#7C6FFF", fontSize: 12, fontWeight: "600" },
  actions: { width: "100%" },
  completeButton: { backgroundColor: "#4CAF82", borderRadius: 14, padding: 20, alignItems: "center" },
  completeButtonText: { color: "#fff", fontSize: 17, fontWeight: "700" },
  abandonButton: { backgroundColor: "#1E1E28", borderRadius: 14, padding: 20, alignItems: "center", borderWidth: 1, borderColor: "#2A2A35" },
  abandonButtonText: { color: "#CF4A4A", fontSize: 16 },
  infoRow: { marginTop: 24 },
  infoText: { color: "#2A2A35", fontSize: 11 },
});
