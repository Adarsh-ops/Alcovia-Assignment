# Alcovia — Offline-First Study Platform

An offline-first study app for grades 6–12 with focus sessions, syllabus progress tracking, multi-device sync, and n8n automation.

---

## Quick Start (Local)

### 1. Server

```bash
cd server
cp .env.example .env
npm install
npm run dev          # Express server on :3000
```

In a second terminal:
```bash
cd server
npm run mock         # Mock notify sink on :3001
```

### 2. Mobile (Expo)

```bash
cd mobile
cp .env.example .env
# Edit .env — set EXPO_PUBLIC_SERVER_URL to your machine's LAN IP if on a real device
# e.g. EXPO_PUBLIC_SERVER_URL=http://192.168.1.42:3000
npm install
npx expo start
```

Open in browser with `w`, or scan the QR with Expo Go.

**Two-device simulation without two physical devices:**
Open two browser windows with separate storage. The easiest way is one normal window + one incognito window, both pointing to the same Expo web URL. Each gets its own `device_meta` table via a separate origin storage namespace.

> **Note for web:** Two tabs of the same origin share IndexedDB/SQLite. To truly isolate two clients, use one normal profile + one incognito window, or two different browser profiles.

### 3. n8n

**Option A — n8n Cloud (free tier)**
1. Create a free account at [app.n8n.cloud](https://app.n8n.cloud)
2. Import `n8n/session_confirmed_workflow.json`
3. Update the `POST to mock notify sink` node URL to your public mock sink or hosted endpoint
4. Activate the workflow
5. Copy the webhook URL and set `N8N_WEBHOOK_URL` in `server/.env`

**Option B — Self-hosted**
```bash
npx n8n
# or: docker compose up n8n
```
Then go to `http://localhost:5678`, import the workflow, activate it.

**Using the WhatsApp workflow:**
Import `n8n/whatsapp_workflow.json` instead. Set these env vars in n8n:
- `WHATSAPP_PHONE_NUMBER_ID` — from Meta Business / WhatsApp API dashboard
- `WHATSAPP_ACCESS_TOKEN` — your permanent token
- `WHATSAPP_RECIPIENT` — recipient phone number in E.164 format (e.g. `+919876543210`)

---


## Deployment

The repo is ready to run as a live demo with Docker:

1. From the repo root, run `docker compose up --build`.
2. Open the app in Expo web or on a device, and set `EXPO_PUBLIC_SERVER_URL` to the public backend URL if you are not on localhost.
3. Open `http://localhost:5678` for n8n, import `n8n/session_confirmed_workflow.json`, and keep the mock notify sink URL as `http://mock-notify:3001/mock-notify` when using Docker Compose.
4. Use two browser profiles or one normal window plus one incognito window to simulate two devices.

If you deploy the backend to a VPS or platform that supports persistent disk, set `DB_PATH` to a mounted volume path and keep `N8N_WEBHOOK_URL` pointed at your n8n instance.

## Docker (all-in-one)

```bash
docker compose up --build
```

This starts:
- `server` on `:3000`
- `mock-notify` on `:3001`
- `n8n` on `:5678`

After first start, import the n8n workflow manually at `http://localhost:5678`.

---

## File Map

```
shared/src/
  types.ts              Domain + sync types (shared between server and mobile)
  crdt.ts               Vector clocks, conflict resolution, topological sort
  constants.ts          COINS_PER_SESSION, grace period, durations, hardcoded user ID

server/src/
  index.ts              Express entry point, CORS, migrations
  db/database.ts        SQLite schema + migrations (better-sqlite3)
  db/migrate.ts         Standalone migration runner
  routes/index.ts       /api/sync, /api/state, /api/dev/* endpoints
  sync/syncEngine.ts    Batch processing, conflict resolution, reward accounting
  sync/notificationDispatcher.ts  n8n webhook dispatch with idempotency
  mockNotifyServer.ts   Mock notification sink (deduplicates on Idempotency-Key)

mobile/
  app/
    _layout.tsx                 Root layout — DB init, sync interval
    (tabs)/_layout.tsx          Tab bar
    (tabs)/index.tsx            Focus tab (session start, stats, history)
    (tabs)/syllabus.tsx         Syllabus tab (subjects + progress)
    (tabs)/devtab.tsx           Dev panel tab
    session.tsx                 Active session timer screen
    subject/[id].tsx            Subject detail (chapters + tasks)
    dev.tsx                     Developer panel + virtual device simulator

  src/
    db/localDb.ts               Local SQLite CRUD + outbox management
    sync/syncEngine.ts          Client sync: outbox drain, remote op apply, profile reconcile
    store/appStore.ts           Zustand store — all app state + actions
    hooks/useSyncInterval.ts    Background sync loop + AppState listener

n8n/
  session_confirmed_workflow.json    Mock sink variant (importable)
  whatsapp_workflow.json             WhatsApp variant (importable)
```

---

## Architecture

### Offline-first: Outbox pattern

Every mutation writes a `SyncOperation` to `sync_outbox` before touching local state, then applies the change optimistically. A 30-second background loop drains the outbox by POSTing to `/api/sync`. If the device is offline, the outbox accumulates and drains on reconnect.

### Multi-device convergence: Operation log + delta sync

The server maintains an append-only `operation_log` with a monotonically increasing `server_sequence`. On each sync, the client sends its `lastKnownServerSequence`; the server returns all other-device operations since that sequence. The client applies those operations locally using the same CRDT resolution rules the server used, so both sides converge to identical state.

### Conflict resolution: Vector clocks + status priority

Task status conflicts are resolved with vector clocks (`shared/src/crdt.ts`):
1. Causal dominance wins (one clock strictly before the other)
2. Among concurrent edits: higher status priority wins (`done > in_progress > not_started`)
3. Remaining ties: lexicographic `operationId` — deterministic and stable

### Idempotent rewards: Three-layer deduplication

1. `applySessionEnded` checks `session.outcome !== null` before doing anything
2. `reward_ledger(session_id PRIMARY KEY)` — the INSERT fails silently on duplicate
3. `notification_log(session_id UNIQUE)` — only the process that wins the INSERT makes the outbound HTTP call

### n8n idempotency

The server passes `idempotencyKey = sessionId` in the webhook payload. n8n forwards it as `Idempotency-Key` to the downstream sink. The mock sink deduplicates on this header. In the WhatsApp workflow, the same key prevents double-firing.

---

## Conflict Scenarios Handled

| Scenario | Resolution |
|----------|-----------|
| Same task status changed on both devices | Vector clock causal dominance; if concurrent, higher status wins (`done` beats `in_progress`) |
| Task edited on one device, deleted on the other | Delete wins; status change on a deleted task is a no-op |
| Same sync message arriving twice | Server: `UNIQUE(operation_id)` silently ignores. Client: `applied_remote_operations` table. |
| Operations arriving out of order | `topologicalSort` reorders by vector clock before applying |
| Focus session synced from both devices | `reward_ledger(session_id PRIMARY KEY)` ensures rewards applied exactly once |
| n8n webhook replayed | `notification_log(session_id UNIQUE)` + `Idempotency-Key` header; mock sink deduplicates |

---

## Dev Panel

Open the **Dev** tab in the app. You can:

- **Toggle online/offline** — simulates network loss; mutations queue in the outbox
- **Sync Now** — manually trigger a sync cycle
- **Reset All** — wipes local and server state (useful between demo runs)
- **Local tab** — see local user profile, server profile side-by-side, and sync state (vector clock, sequence numbers)
- **Outbox tab** — see pending operations waiting to sync
- **Op Log tab** — server-side operation log with sequence numbers
- **Notifications tab** — notification dispatch log with status (delivered/failed/pending)
- **Rewards tab** — reward ledger showing coins and streak per session
- **Sim tab** — add virtual device identities, send `SUBJECT_CREATED`, `TASK_STATUS_CHANGED`, or a complete 25-minute `SESSION_ENDED` success directly to the server as a separate device

### Demo script for the assignment video

1. Open two browser windows (normal + incognito) — both show Device A and Device B in the Dev panel
2. Take both offline (toggle in Dev panel)
3. On Device A: complete a 25-min focus session (use the 25-min duration, wait, or use Sim tab for instant)
4. On Device B: complete another focus session
5. On Device A: open a subject, set a task to **Done**
6. On Device B: set the same task to **In Progress** (concurrent edit)
7. Bring both devices online — watch the outbox drain and both reach identical state
8. Check Notifications tab — exactly one entry for each session, status "delivered"
9. Check Rewards tab — each session appears once; streak and coins are correct

---

## What Was Left Out / Next Steps

- **Real WhatsApp delivery**: The WhatsApp workflow JSON is complete but requires a Meta Business account. The mock sink is production-equivalent for testing.
- **3+ devices**: The sync protocol supports N devices. The virtual device simulator in the Dev Panel lets you test this without extra hardware.
- **Efficient sync already implemented**: Clients exchange only operations since `lastKnownServerSequence`, not full state.
- **Crash recovery mid-session**: The active session state is in Zustand (in-memory). On app restart the session is lost. Persisting `activeSession` to `device_meta` would fix this; not implemented.
- **User-visible conflict surfacing**: Conflicts are auto-resolved silently. A future improvement would surface a banner ("This task was updated on another device — we applied the higher status") when a remote operation overwrites a local change.
- **Auth**: A single hardcoded `student_001` ID is used. Real auth (JWT or Expo SecureStore) would be needed in production.
- **Property/fuzz testing**: Not implemented. Would use fast-check to generate random operation sequences across N virtual devices and assert convergence.
