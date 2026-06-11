# DECISIONS.md

## Data and Sync Model

### On-device storage

Every device runs an embedded SQLite database (via `expo-sqlite` on the client, `better-sqlite3` on the server). The schema is identical on both sides. A `sync_outbox` table queues every mutation that has not yet been acknowledged by the server. An `applied_remote_operations` table prevents the same remote operation being applied twice locally, even if the server returns it in multiple sync rounds.

### Operation log (server-side)

The server maintains an append-only `operation_log` table with an `AUTOINCREMENT` primary key (`server_sequence`). Every accepted operation gets a globally-ordered sequence number. Clients send their `lastKnownServerSequence` with each sync batch; the server returns every other-device operation since that sequence. This is a delta pull: clients exchange only what changed, not the whole state.

### Outbox pattern

Every user action (create task, change status, start/end session) writes a `SyncOperation` to the local `sync_outbox` before touching local state, then applies the change optimistically. A background loop (`useSyncInterval`) drains the outbox by POSTing batches to `/api/sync`. On success, acknowledged operation IDs are deleted from the outbox. If the device is offline, the outbox accumulates and drains on reconnect.

### Operation IDs are deterministic

Each operation ID is `{deviceId}:{localSequenceNumber}`. This is stable across retries — sending the same batch twice produces the same IDs. The server's `operation_log` has `UNIQUE(operation_id)`, so duplicates are silently ignored at the DB constraint level.

---

## Conflict Resolution

### Why not wall-clock timestamps

Device clocks can be wrong, can be manipulated, and devices that are offline will produce timestamps that look "in the past" relative to the server at sync time. Two concurrent offline edits can have arbitrarily close timestamps. Using wall-clock last-write-wins would silently discard valid data.

### Vector clocks

Every task carries a `vector_clock_json` column — a map of `{deviceId → logicalTime}`. Every time a device mutates a task it increments its own entry in the clock. The CRDT in `shared/src/crdt.ts` provides three primitives:

- `compareClocks(a, b)` → causal relation: `before | after | concurrent | equal`
- `mergeClock(a, b)` → component-wise max
- `resolveTaskStatusConflict(local, remote)` → deterministic winner

### Task status conflict rules (in order)

1. **Causal dominance** — if one clock strictly dominates the other, that operation wins. This handles "I was on laptop, made change A, synced; phone saw change A and then made change B → change B wins."
2. **Status priority** — if clocks are concurrent (`done > in_progress > not_started`). A student marking something done offline should beat someone else reverting it to in-progress.
3. **Operand ID tie-break** — lexicographic comparison of `operationId` strings. Deterministic and stable.

Every device independently applies this rule in the same order after receiving the same operations from the server. Because the rule is a pure function, two devices that have seen the same operation set will always converge to identical task statuses.

### Task edited on one device, deleted on another

The server's `applyTaskDeleted` sets `deleted_at` only if it is currently `NULL`. The client's `applyRemoteOperation` for `TASK_DELETED` does the same. Whichever arrives first wins — the task ends up soft-deleted. If the status-change arrives after deletion, it finds no live row and is a no-op (the server returns `ok: false`, but the operation is still logged to prevent re-processing). The net result: delete beats edit. This is a deliberate choice: if a teacher deleted a chapter, letting stale edits resurrect tasks would be confusing.

### Same sync message arriving twice or out of order

- **Duplicates**: the server's `operation_log` unique constraint and the client's `applied_remote_operations` table each independently deduplicate. The operation is idempotent — processing it once or a hundred times yields the same state.
- **Out-of-order**: `topologicalSort` in `shared/src/crdt.ts` reorders operations by their vector clocks before applying them. Operations that are causally unrelated (concurrent) are ordered by `operationId` as a stable tie-break, ensuring every device processes them in the same sequence.

---

## Why Two Devices Always End Up Identical

1. The server's `operation_log` is the single source of truth for ordering. Once an operation reaches the server, it gets a `server_sequence` that never changes.
2. Delta sync ensures every client eventually receives every operation from every other client (the sync loop keeps running until `remoteOperations` is empty).
3. `topologicalSort` + deterministic conflict resolution means: given the same set of operations, every device independently computes the same final state.
4. Server-authoritative profile reconciliation (`reconcileServerProfile`) overwrites local streak/coins/minutes after every sync, so optimistic local accounting never permanently diverges.

There is no peer-to-peer communication — all sync goes through the server. Two devices cannot each claim a different operation ordering.

---

## Idempotency in the Backend

**Operations**: `INSERT OR IGNORE` into `operation_log(operation_id UNIQUE)`. Replaying a batch is safe.

**Rewards** (`reward_ledger`): `session_id TEXT PRIMARY KEY`. `awardSessionRewards` checks for an existing row before doing anything. Even if `applySessionEnded` runs twice (e.g. both devices sync the same session), the second call finds `session.outcome !== null` and exits early. The reward ledger insert will also fail on the second attempt.

**Notification dispatch** (`notification_log`): `INSERT OR IGNORE INTO notification_log(session_id UNIQUE)`. The `changes` count tells us whether we won the race. Only the process that wins the insert makes the outbound HTTP call. Concurrent dispatch attempts for the same session race on this insert; exactly one makes the call.

---

## Idempotency in n8n

The n8n workflow receives `idempotencyKey = sessionId` in the request body and forwards it as the `Idempotency-Key` header to the mock notify sink (or WhatsApp API). The mock notify server (`mockNotifyServer.ts`) maintains an in-memory `Map<idempotencyKey, entry>` and returns `{ duplicate: true }` without logging on repeated keys. For the WhatsApp workflow, Meta's Send Message API is idempotent when you send the same message to the same recipient with the same content — and n8n's HTTP Request node can be extended with a set-variable node keyed on `idempotencyKey` to short-circuit replays.

The server guarantees the webhook fires at most once per session (via `notification_log`), so in the normal case n8n never sees a duplicate. The deduplication in n8n is a second safety net for the case where the server crashes after firing but before marking delivery, then retries on restart.

---

## One Tradeoff Made

**Optimistic local rewards vs. server-authoritative reconciliation.** When a student completes a session offline, the client immediately increments streak, coins, and daily minutes (`applySuccessRewardsLocally`). This makes the UI feel instant. After sync, the server's values overwrite the client's (`reconcileServerProfile`).

The tradeoff: if the student completes sessions on two offline devices, each device will show its own optimistic count. After both sync, the server's authoritative count (correctly computed once per session via `reward_ledger`) will be reconciled back to both clients, and the final numbers will be correct — but there will be a visible "correction" moment where the UI snaps to the server value.

The alternative is to hold rewards in "pending" state locally and only credit them after server confirmation. This would be more honest but would make the app feel unresponsive offline — a student finishes a hard 90-minute session with no network and sees zero reward. We chose the optimistic path because the correction only hurts in the edge case of offline multi-device simultaneous sessions, and the correct value is always shown after sync.

---

## Where the Sync Could Still Break

- **Clock skew in `topologicalSort`**: the sort is correct for operations that have a causal relationship. For truly concurrent operations (same logical time, different devices), the `operationId` tie-break is stable across all nodes — but only because we never mutate `operationId`. If a buggy client changed its ID on retry, the sort order could differ.
- **Large offline queues**: the server returns at most 500 remote operations per sync. A device offline for a long time would need multiple round-trips to catch up. The current code sets `lastKnownServerSequence` after each round, so it will converge — it just takes N rounds instead of 1.
- **Session started on device A, ended on device B**: if both events sync together, it works. If only the `SESSION_ENDED` arrives first (before `SESSION_STARTED`), the server returns `ok: false` ("session not found"). The outbox will retry, but if the start operation is lost permanently (device A is destroyed), the end will never apply. We mitigate this by always sending `SESSION_STARTED` before `SESSION_ENDED` in the same batch when known.
- **Network drops mid-sync**: the fetch call will throw, the outbox is not cleared, and the next sync attempt will resend. This is safe because operations are idempotent. However, partially applied server-side batches (the transaction handles this — either all ops in a batch are logged or none are, but the client doesn't know which were accepted before the connection dropped) mean the client will resend already-accepted ops. The server silently ignores them.
