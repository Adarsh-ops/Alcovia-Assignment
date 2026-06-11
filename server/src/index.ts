import "dotenv/config";
import express from "express";
import cors from "cors";
import { runMigrations, getDb } from "./db/database";
import { router } from "./routes/index";
import { retryPendingNotifications } from "./sync/notificationDispatcher";

const app = express();
const PORT = process.env.PORT ?? 3000;

app.use(cors());
app.use(express.json({ limit: "5mb" }));

app.use("/api", router);

app.get("/health", (_req, res) => res.json({ ok: true, ts: new Date().toISOString() }));

runMigrations();

void retryPendingNotifications(getDb()).catch((err) => {
  console.error("[notification] initial retry failed:", err);
});

setInterval(() => {
  retryPendingNotifications(getDb()).catch((err) => {
    console.error("[notification] retry loop failed:", err);
  });
}, 60_000);

app.listen(PORT, () => {
  console.log(`[server] listening on http://localhost:${PORT}`);
});
