import type { Database } from "better-sqlite3";
import type { SessionConfirmedEvent } from "../../../shared/src/types";

const N8N_WEBHOOK_URL = process.env.N8N_WEBHOOK_URL ?? "http://localhost:5678/webhook/session-confirmed";

export async function dispatchSessionNotification(db: Database, event: SessionConfirmedEvent): Promise<void> {
  const existing = db
    .prepare("SELECT status FROM notification_log WHERE session_id = ?")
    .get(event.sessionId) as { status: string } | undefined;

  if (existing?.status === "delivered") return;

  if (!existing) {
    db.prepare("INSERT INTO notification_log (session_id, payload, status) VALUES (?, ?, 'pending')")
      .run(event.sessionId, JSON.stringify(event));
  } else {
    db.prepare("UPDATE notification_log SET payload = ?, status = 'pending', response_code = NULL, error = NULL WHERE session_id = ?")
      .run(JSON.stringify(event), event.sessionId);
  }

  try {
    const response = await fetch(N8N_WEBHOOK_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": event.idempotencyKey,
      },
      body: JSON.stringify(event),
    });

    db.prepare("UPDATE notification_log SET status = ?, response_code = ? WHERE session_id = ?")
      .run(response.ok ? "delivered" : "failed", response.status, event.sessionId);
  } catch (err) {
    db.prepare("UPDATE notification_log SET status = 'failed', error = ? WHERE session_id = ?")
      .run((err as Error).message, event.sessionId);
    console.error(`[notification] dispatch failed for session ${event.sessionId}:`, err);
  }
}

export async function retryPendingNotifications(db: Database): Promise<void> {
  const pending = db
    .prepare("SELECT session_id, payload FROM notification_log WHERE status IN ('pending', 'failed') ORDER BY dispatched_at ASC LIMIT 25")
    .all() as Array<{ session_id: string; payload: string }>;

  for (const row of pending) {
    try {
      const event = JSON.parse(row.payload) as SessionConfirmedEvent;
      await dispatchSessionNotification(db, event);
    } catch (err) {
      console.error(`[notification] retry failed for session ${row.session_id}:`, err);
    }
  }
}
