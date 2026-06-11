import React, { useState, useEffect, useCallback } from "react";
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  RefreshControl, TextInput, Modal, Alert,
} from "react-native";
import { v4 as uuidv4 } from "uuid";
import { useAppStore } from "../src/store/appStore";
import { getPendingOperations, getUserProfile, getLocalDb, getMetaValue } from "../src/db/localDb";
import { getOrCreateDeviceId } from "../src/sync/syncEngine";
import type { SyncOperation, VectorClock } from "@shared/types";

const SERVER_URL = process.env.EXPO_PUBLIC_SERVER_URL ?? "http://localhost:3000";

type Tab = "local" | "outbox" | "server-log" | "notifications" | "rewards" | "sim";

interface VirtualDevice {
  deviceId: string;
  label: string;
  vectorClock: VectorClock;
  localSequence: number;
}

export default function DevPanel() {
  const [activeTab, setActiveTab] = useState<Tab>("local");
  const [serverData, setServerData] = useState<Record<string, any>>({});
  const [refreshing, setRefreshing] = useState(false);
  const [virtualDevices, setVirtualDevices] = useState<VirtualDevice[]>([]);
  const [showAddDevice, setShowAddDevice] = useState(false);
  const [newDeviceLabel, setNewDeviceLabel] = useState("");
  const [selectedVirtualDevice, setSelectedVirtualDevice] = useState<string | null>(null);
  const [simSubjectTitle, setSimSubjectTitle] = useState("");
  const [simTaskStatus, setSimTaskStatus] = useState("done");
  const [simTargetTaskId, setSimTargetTaskId] = useState("");

  const isOnline = useAppStore((s) => s.isOnline);
  const setOnline = useAppStore((s) => s.setOnline);
  const triggerSync = useAppStore((s) => s.triggerSync);
  const isSyncing = useAppStore((s) => s.isSyncing);
  const lastSyncAt = useAppStore((s) => s.lastSyncAt);
  const syncError = useAppStore((s) => s.syncError);
  const deviceId = useAppStore((s) => s.deviceId);
  const loadAll = useAppStore((s) => s.loadAll);

  const [localState, setLocalState] = useState<{
    profile: any;
    pendingOps: SyncOperation[];
    vectorClock: Record<string, number>;
    lastServerSequence: number;
    localSequence: number;
  } | null>(null);

  const refreshLocalState = useCallback(() => {
    setLocalState({
      profile: getUserProfile(),
      pendingOps: getPendingOperations(),
      vectorClock: JSON.parse(getMetaValue("vectorClock") ?? "{}"),
      lastServerSequence: Number(getMetaValue("lastServerSequence") ?? "0"),
      localSequence: Number(getMetaValue("localSequence") ?? "0"),
    });
  }, []);

  const fetchServerData = useCallback(async () => {
    if (!isOnline) return;
    try {
      const [log, notifs, rewards, profile] = await Promise.all([
        fetch(`${SERVER_URL}/api/dev/operation-log?limit=40`).then((r) => r.json()),
        fetch(`${SERVER_URL}/api/dev/notification-log`).then((r) => r.json()),
        fetch(`${SERVER_URL}/api/dev/reward-ledger`).then((r) => r.json()),
        fetch(`${SERVER_URL}/api/dev/user-profile`).then((r) => r.json()),
      ]);
      setServerData({ log, notifs, rewards, profile });
    } catch {}
  }, [isOnline]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    refreshLocalState();
    await fetchServerData();
    setRefreshing(false);
  }, [refreshLocalState, fetchServerData]);

  useEffect(() => {
    refreshLocalState();
    fetchServerData();
  }, []);

  async function handleReset() {
    Alert.alert("Reset All Data", "Wipes local and server state. Cannot be undone.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Reset", style: "destructive", onPress: async () => {
          try {
            await fetch(`${SERVER_URL}/api/dev/reset`, { method: "POST" });
          } catch {}
          getLocalDb().execSync(`
            DELETE FROM sync_outbox;
            DELETE FROM applied_remote_operations;
            DELETE FROM focus_sessions;
            DELETE FROM tasks;
            DELETE FROM chapters;
            DELETE FROM subjects;
            UPDATE user_profile SET focus_streak=0, total_coins=0, daily_focus_minutes=0, last_active_date='' WHERE id='student_001';
            DELETE FROM device_meta WHERE key IN ('vectorClock','localSequence','lastServerSequence');
          `);
          setVirtualDevices([]);
          loadAll();
          refreshLocalState();
        },
      },
    ]);
  }

  function addVirtualDevice() {
    if (!newDeviceLabel.trim()) return;
    const newDevice: VirtualDevice = {
      deviceId: `vdev_${uuidv4().slice(0, 8)}`,
      label: newDeviceLabel.trim(),
      vectorClock: {},
      localSequence: 0,
    };
    setVirtualDevices((prev) => [...prev, newDevice]);
    setNewDeviceLabel("");
    setShowAddDevice(false);
  }

  function buildVirtualOp(device: VirtualDevice, type: SyncOperation["type"], payload: Record<string, unknown>): SyncOperation {
    const seq = device.localSequence + 1;
    const clock = { ...device.vectorClock, [device.deviceId]: (device.vectorClock[device.deviceId] ?? 0) + 1 };
    return {
      operationId: `${device.deviceId}:${seq}`,
      deviceId: device.deviceId,
      sequenceNumber: seq,
      type,
      payload,
      vectorClock: clock,
      clientTimestamp: new Date().toISOString(),
    };
  }

  function updateVirtualDevice(deviceId: string, op: SyncOperation) {
    setVirtualDevices((prev) =>
      prev.map((d) =>
        d.deviceId === deviceId
          ? { ...d, vectorClock: op.vectorClock, localSequence: op.sequenceNumber }
          : d
      )
    );
  }

  async function sendVirtualOp(device: VirtualDevice, op: SyncOperation) {
    if (!isOnline) {
      Alert.alert("Offline", "Enable online mode first to send virtual device operations.");
      return;
    }
    try {
      const batch = {
        deviceId: device.deviceId,
        operations: [op],
        lastKnownServerSequence: 0,
      };
      const response = await fetch(`${SERVER_URL}/api/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(batch),
      });
      const result = await response.json();
      updateVirtualDevice(device.deviceId, op);
      await triggerSync();
      await refresh();
      Alert.alert("Virtual Op Sent", `Accepted: ${result.accepted?.length ?? 0}\nRejected: ${result.rejected?.length ?? 0}`);
    } catch (err) {
      Alert.alert("Error", (err as Error).message);
    }
  }

  async function simCreateSubject(device: VirtualDevice) {
    if (!simSubjectTitle.trim()) { Alert.alert("Enter a subject title first"); return; }
    const subjectId = uuidv4();
    const op = buildVirtualOp(device, "SUBJECT_CREATED", {
      subjectId,
      title: simSubjectTitle.trim(),
      colorHex: "#FF6B6B",
      createdAt: new Date().toISOString(),
    });
    await sendVirtualOp(device, op);
    setSimSubjectTitle("");
  }

  async function simChangeTaskStatus(device: VirtualDevice) {
    if (!simTargetTaskId.trim()) { Alert.alert("Enter a task ID first"); return; }
    const op = buildVirtualOp(device, "TASK_STATUS_CHANGED", {
      taskId: simTargetTaskId.trim(),
      newStatus: simTaskStatus,
    });
    await sendVirtualOp(device, op);
  }

  async function simCompleteSession(device: VirtualDevice) {
    const sessionId = uuidv4();
    const startedAt = new Date(Date.now() - 25 * 60 * 1000).toISOString();
    const endedAt = new Date().toISOString();
    const startOp = buildVirtualOp(device, "SESSION_STARTED", { sessionId, durationSeconds: 1500, startedAt });
    const updatedDevice = { ...device, vectorClock: startOp.vectorClock, localSequence: startOp.sequenceNumber };
    const endOp = buildVirtualOp(updatedDevice, "SESSION_ENDED", { sessionId, outcome: "success", endedAt, durationSeconds: 1500 });

    if (!isOnline) { Alert.alert("Offline", "Enable online mode first."); return; }

    try {
      const batch = {
        deviceId: device.deviceId,
        operations: [startOp, endOp],
        lastKnownServerSequence: 0,
      };
      const response = await fetch(`${SERVER_URL}/api/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(batch),
      });
      const result = await response.json();
      updateVirtualDevice(device.deviceId, endOp);
      await triggerSync();
      await refresh();
      Alert.alert("Virtual Session Sent", `Session ${sessionId.slice(0, 8)}…\nAccepted: ${result.accepted?.length ?? 0}`);
    } catch (err) {
      Alert.alert("Error", (err as Error).message);
    }
  }

  const TABS: { key: Tab; label: string }[] = [
    { key: "local", label: "Local" },
    { key: "outbox", label: `Outbox (${localState?.pendingOps.length ?? 0})` },
    { key: "server-log", label: "Op Log" },
    { key: "notifications", label: "Notifs" },
    { key: "rewards", label: "Rewards" },
    { key: "sim", label: `Sim (${virtualDevices.length})` },
  ];

  return (
    <View style={styles.container}>
      <View style={styles.controls}>
        <TouchableOpacity
          style={[styles.pill, isOnline ? styles.pillOnline : styles.pillOffline]}
          onPress={() => setOnline(!isOnline)}
        >
          <Text style={styles.pillText}>{isOnline ? "● Online" : "○ Offline"}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.pill, isSyncing && styles.pillSyncing]} onPress={triggerSync} disabled={isSyncing || !isOnline}>
          <Text style={styles.pillText}>{isSyncing ? "Syncing…" : "Sync Now"}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.pill, styles.pillDanger]} onPress={handleReset}>
          <Text style={styles.pillText}>Reset All</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.statusLine}>
        <Text style={styles.statusText}>Device: {deviceId}</Text>
        {lastSyncAt && <Text style={styles.statusText}>Last sync: {new Date(lastSyncAt).toLocaleTimeString()}</Text>}
        {syncError && <Text style={styles.errorText}>Error: {syncError}</Text>}
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabs}>
        {TABS.map((t) => (
          <TouchableOpacity key={t.key} style={[styles.tab, activeTab === t.key && styles.tabActive]} onPress={() => setActiveTab(t.key)}>
            <Text style={[styles.tabText, activeTab === t.key && styles.tabTextActive]}>{t.label}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      <ScrollView style={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}>
        {activeTab === "local" && localState && (
          <View>
            <Section title="User Profile — Local">
              <KV label="Streak" value={localState.profile.focusStreak} />
              <KV label="Coins" value={localState.profile.totalCoins} />
              <KV label="Daily mins" value={localState.profile.dailyFocusMinutes} />
              <KV label="Last active" value={localState.profile.lastActiveDate || "—"} />
            </Section>
            <Section title="User Profile — Server">
              <KV label="Streak" value={serverData.profile?.focus_streak ?? "?"} />
              <KV label="Coins" value={serverData.profile?.total_coins ?? "?"} />
              <KV label="Daily mins" value={serverData.profile?.daily_focus_minutes ?? "?"} />
            </Section>
            <Section title="Sync State">
              <KV label="Local sequence" value={localState.localSequence} />
              <KV label="Last server seq" value={localState.lastServerSequence} />
              <KV label="Vector clock" value={JSON.stringify(localState.vectorClock)} />
            </Section>
          </View>
        )}

        {activeTab === "outbox" && (
          <View>
            {localState?.pendingOps.length === 0
              ? <Text style={styles.empty}>Outbox empty</Text>
              : localState?.pendingOps.map((op) => (
                <View key={op.operationId} style={styles.opRow}>
                  <Text style={styles.opType}>{op.type}</Text>
                  <Text style={styles.opId}>{op.operationId}</Text>
                  <Text style={styles.opMono}>{JSON.stringify(op.payload, null, 2)}</Text>
                </View>
              ))
            }
          </View>
        )}

        {activeTab === "server-log" && (
          <View>
            {(serverData.log ?? []).map((row: any) => (
              <View key={row.server_sequence} style={styles.opRow}>
                <View style={styles.opHeader}>
                  <Text style={styles.opType}>{row.type}</Text>
                  <Text style={styles.seqBadge}>#{row.server_sequence}</Text>
                </View>
                <Text style={styles.opId}>{row.device_id} · {row.operation_id}</Text>
                <Text style={styles.opMono}>{JSON.stringify(JSON.parse(row.payload), null, 2)}</Text>
              </View>
            ))}
            {!serverData.log && <Text style={styles.empty}>No data (offline?)</Text>}
          </View>
        )}

        {activeTab === "notifications" && (
          <View>
            {(serverData.notifs ?? []).map((n: any) => (
              <View key={n.id} style={styles.opRow}>
                <View style={styles.opHeader}>
                  <Text style={styles.opType}>{n.session_id.slice(0, 14)}…</Text>
                  <Text style={[styles.statusBadge, n.status === "delivered" ? styles.badgeGreen : styles.badgeRed]}>
                    {n.status}
                  </Text>
                </View>
                <Text style={styles.opId}>{n.dispatched_at}</Text>
                {n.response_code != null && <Text style={styles.opId}>HTTP {n.response_code}</Text>}
                {n.error && <Text style={styles.errorText}>{n.error}</Text>}
                <Text style={styles.opMono}>{JSON.stringify(JSON.parse(n.payload), null, 2)}</Text>
              </View>
            ))}
            {!serverData.notifs && <Text style={styles.empty}>No data (offline?)</Text>}
          </View>
        )}

        {activeTab === "rewards" && (
          <View>
            {(serverData.rewards ?? []).map((r: any) => (
              <View key={r.session_id} style={styles.opRow}>
                <Text style={styles.opType}>{r.session_id.slice(0, 16)}…</Text>
                <KV label="Coins" value={r.coins_awarded} />
                <KV label="Minutes" value={r.minutes_logged} />
                <KV label="Streak after" value={r.streak_after} />
                <Text style={styles.opId}>{r.processed_at}</Text>
              </View>
            ))}
            {!serverData.rewards && <Text style={styles.empty}>No data (offline?)</Text>}
          </View>
        )}

        {activeTab === "sim" && (
          <View style={styles.simContainer}>
            <Text style={styles.simInfo}>
              Virtual devices send operations directly to the server as a separate device identity.
              Use this to test multi-device conflict resolution without running a second simulator.
            </Text>

            {virtualDevices.map((device) => (
              <View key={device.deviceId} style={styles.deviceCard}>
                <View style={styles.deviceHeader}>
                  <Text style={styles.deviceLabel}>{device.label}</Text>
                  <Text style={styles.deviceId}>{device.deviceId}</Text>
                </View>
                <KV label="Seq" value={device.localSequence} />
                <KV label="Clock" value={JSON.stringify(device.vectorClock)} />

                <Text style={styles.simSectionLabel}>Create Subject</Text>
                <TextInput
                  style={styles.simInput}
                  placeholder="Subject title"
                  placeholderTextColor="#3A3A50"
                  value={simSubjectTitle}
                  onChangeText={setSimSubjectTitle}
                />
                <TouchableOpacity style={styles.simButton} onPress={() => simCreateSubject(device)}>
                  <Text style={styles.simButtonText}>Send SUBJECT_CREATED</Text>
                </TouchableOpacity>

                <Text style={styles.simSectionLabel}>Change Task Status</Text>
                <TextInput
                  style={styles.simInput}
                  placeholder="Task ID (copy from Op Log)"
                  placeholderTextColor="#3A3A50"
                  value={simTargetTaskId}
                  onChangeText={setSimTargetTaskId}
                />
                <View style={styles.statusRow}>
                  {["not_started", "in_progress", "done"].map((s) => (
                    <TouchableOpacity
                      key={s}
                      style={[styles.statusChip, simTaskStatus === s && styles.statusChipActive]}
                      onPress={() => setSimTaskStatus(s)}
                    >
                      <Text style={[styles.statusChipText, simTaskStatus === s && styles.statusChipTextActive]}>{s}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <TouchableOpacity style={styles.simButton} onPress={() => simChangeTaskStatus(device)}>
                  <Text style={styles.simButtonText}>Send TASK_STATUS_CHANGED</Text>
                </TouchableOpacity>

                <Text style={styles.simSectionLabel}>Focus Session</Text>
                <TouchableOpacity style={[styles.simButton, styles.simButtonSuccess]} onPress={() => simCompleteSession(device)}>
                  <Text style={styles.simButtonText}>Send 25-min SUCCESS session</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.simButton, styles.simButtonDanger]}
                  onPress={() => Alert.alert("Remove Device", `Remove "${device.label}"?`, [
                    { text: "Cancel", style: "cancel" },
                    { text: "Remove", style: "destructive", onPress: () => setVirtualDevices((prev) => prev.filter((d) => d.deviceId !== device.deviceId)) },
                  ])}
                >
                  <Text style={styles.simButtonText}>Remove Device</Text>
                </TouchableOpacity>
              </View>
            ))}

            <TouchableOpacity style={styles.addDeviceButton} onPress={() => setShowAddDevice(true)}>
              <Text style={styles.addDeviceText}>+ Add Virtual Device</Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>

      <Modal visible={showAddDevice} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <Text style={styles.modalTitle}>New Virtual Device</Text>
            <TextInput
              style={styles.simInput}
              placeholder="Device label (e.g. iPad, Device B)"
              placeholderTextColor="#3A3A50"
              value={newDeviceLabel}
              onChangeText={setNewDeviceLabel}
              autoFocus
            />
            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.cancelButton} onPress={() => setShowAddDevice(false)}>
                <Text style={styles.cancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.confirmButton} onPress={addVirtualDevice}>
                <Text style={styles.confirmText}>Add</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

function KV({ label, value }: { label: string; value: any }) {
  return (
    <View style={styles.kvRow}>
      <Text style={styles.kvLabel}>{label}</Text>
      <Text style={styles.kvValue}>{String(value)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#0F0F14" },
  controls: {
    flexDirection: "row", gap: 8, padding: 12,
    backgroundColor: "#16161E", borderBottomWidth: 1, borderBottomColor: "#2A2A35", flexWrap: "wrap",
  },
  pill: { backgroundColor: "#2A2A35", paddingHorizontal: 12, paddingVertical: 7, borderRadius: 6 },
  pillOnline: { backgroundColor: "#1A2A1A" },
  pillOffline: { backgroundColor: "#2A1A1A" },
  pillSyncing: { backgroundColor: "#2A2550" },
  pillDanger: { backgroundColor: "#2A1414" },
  pillText: { color: "#C8C8D8", fontSize: 12, fontWeight: "600" },
  statusLine: { paddingHorizontal: 12, paddingVertical: 6, gap: 2 },
  statusText: { color: "#3A3A50", fontSize: 11 },
  errorText: { color: "#CF4A4A", fontSize: 11 },
  tabs: { borderBottomWidth: 1, borderBottomColor: "#2A2A35", backgroundColor: "#16161E", maxHeight: 42 },
  tab: { paddingHorizontal: 16, paddingVertical: 10 },
  tabActive: { borderBottomWidth: 2, borderBottomColor: "#7C6FFF" },
  tabText: { color: "#555570", fontSize: 13 },
  tabTextActive: { color: "#7C6FFF", fontWeight: "600" },
  content: { flex: 1 },
  section: {
    marginHorizontal: 12, marginTop: 14,
    backgroundColor: "#16161E", borderRadius: 8, borderWidth: 1, borderColor: "#2A2A35", overflow: "hidden",
  },
  sectionTitle: {
    fontSize: 11, fontWeight: "700", color: "#555570", letterSpacing: 1.2,
    paddingHorizontal: 12, paddingVertical: 8, backgroundColor: "#1A1A24",
  },
  kvRow: {
    flexDirection: "row", justifyContent: "space-between",
    paddingHorizontal: 12, paddingVertical: 8, borderTopWidth: 1, borderTopColor: "#1E1E28",
  },
  kvLabel: { color: "#555570", fontSize: 13 },
  kvValue: { color: "#C8C8D8", fontSize: 13, fontWeight: "500", maxWidth: "60%", textAlign: "right" },
  opRow: { margin: 8, marginBottom: 0, backgroundColor: "#16161E", borderRadius: 8, padding: 10, borderWidth: 1, borderColor: "#2A2A35" },
  opHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  opType: { color: "#7C6FFF", fontSize: 12, fontWeight: "700", marginBottom: 2 },
  seqBadge: { backgroundColor: "#2A2A35", color: "#555570", fontSize: 11, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 },
  statusBadge: { fontSize: 11, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 4, fontWeight: "600" },
  badgeGreen: { backgroundColor: "#1A2A1A", color: "#4CAF82" },
  badgeRed: { backgroundColor: "#2A1A1A", color: "#CF4A4A" },
  opId: { color: "#3A3A50", fontSize: 10, marginBottom: 4 },
  opMono: { color: "#555570", fontSize: 10, fontFamily: "monospace", marginTop: 4 },
  empty: { color: "#3A3A50", textAlign: "center", padding: 32, fontSize: 14 },
  simContainer: { padding: 12 },
  simInfo: { color: "#3A3A50", fontSize: 12, marginBottom: 16, lineHeight: 18 },
  deviceCard: { backgroundColor: "#16161E", borderRadius: 10, borderWidth: 1, borderColor: "#2A2A35", padding: 14, marginBottom: 16 },
  deviceHeader: { marginBottom: 10 },
  deviceLabel: { color: "#E8E8F0", fontSize: 15, fontWeight: "700" },
  deviceId: { color: "#3A3A50", fontSize: 10, marginTop: 2 },
  simSectionLabel: { color: "#555570", fontSize: 11, fontWeight: "700", letterSpacing: 1, marginTop: 14, marginBottom: 8 },
  simInput: {
    backgroundColor: "#0F0F14", borderWidth: 1, borderColor: "#2A2A35",
    borderRadius: 8, padding: 10, fontSize: 13, color: "#E8E8F0", marginBottom: 8,
  },
  simButton: { backgroundColor: "#2A2550", borderRadius: 8, padding: 10, alignItems: "center", marginBottom: 8 },
  simButtonSuccess: { backgroundColor: "#1A2A1A" },
  simButtonDanger: { backgroundColor: "#2A1414", marginTop: 8 },
  simButtonText: { color: "#C8C8D8", fontSize: 13, fontWeight: "600" },
  statusRow: { flexDirection: "row", gap: 6, marginBottom: 8 },
  statusChip: { flex: 1, padding: 8, borderRadius: 6, backgroundColor: "#1E1E28", alignItems: "center" },
  statusChipActive: { backgroundColor: "#2A2550", borderWidth: 1, borderColor: "#7C6FFF" },
  statusChipText: { color: "#555570", fontSize: 11 },
  statusChipTextActive: { color: "#7C6FFF" },
  addDeviceButton: { borderWidth: 1, borderColor: "#2A2A35", borderStyle: "dashed", borderRadius: 10, padding: 14, alignItems: "center" },
  addDeviceText: { color: "#555570", fontSize: 14 },
  modalOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.7)", justifyContent: "flex-end" },
  modalSheet: { backgroundColor: "#16161E", borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 24, borderWidth: 1, borderColor: "#2A2A35" },
  modalTitle: { fontSize: 18, fontWeight: "700", color: "#E8E8F0", marginBottom: 16 },
  modalActions: { flexDirection: "row", gap: 12, marginTop: 8 },
  cancelButton: { flex: 1, padding: 14, borderRadius: 8, backgroundColor: "#0F0F14", alignItems: "center" },
  cancelText: { color: "#555570", fontSize: 15 },
  confirmButton: { flex: 1, padding: 14, borderRadius: 8, backgroundColor: "#7C6FFF", alignItems: "center" },
  confirmText: { color: "#fff", fontSize: 15, fontWeight: "600" },
});
