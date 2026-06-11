import express from "express";

const app = express();
app.use(express.json());

const received = new Map<string, { message: string; sessionId: string; receivedAt: string; metadata: unknown }>();

app.post("/mock-notify", (req, res) => {
  const key = req.headers["idempotency-key"] as string | undefined;

  if (!key) {
    return res.status(400).json({ error: "Missing Idempotency-Key header" });
  }

  if (received.has(key)) {
    console.log(`[mock-notify] duplicate skipped: ${key}`);
    return res.json({ ok: true, duplicate: true });
  }

  const entry = {
    message: req.body.message,
    sessionId: req.body.sessionId,
    metadata: req.body.metadata ? JSON.parse(req.body.metadata) : {},
    receivedAt: new Date().toISOString(),
  };
  received.set(key, entry);
  console.log(`[mock-notify] ✓ ${entry.message}`);

  res.json({ ok: true, duplicate: false });
});

app.get("/mock-notify/log", (_req, res) => {
  res.json([...received.values()]);
});

const PORT = process.env.PORT ?? 3001;
app.listen(PORT, () => console.log(`Mock notify server on http://localhost:${PORT}`));
