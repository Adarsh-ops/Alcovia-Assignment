import { useEffect, useRef } from "react";
import { AppState, AppStateStatus } from "react-native";
import { useAppStore } from "../store/appStore";

const SYNC_INTERVAL_MS = 30_000;

export function useSyncInterval() {
  const triggerSync = useAppStore((s) => s.triggerSync);
  const isOnline = useAppStore((s) => s.isOnline);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  function start() {
    if (intervalRef.current) return;
    intervalRef.current = setInterval(() => {
      triggerSync();
    }, SYNC_INTERVAL_MS);
  }

  function stop() {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  }

  useEffect(() => {
    if (isOnline) {
      triggerSync();
      start();
    } else {
      stop();
    }
    return stop;
  }, [isOnline]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (state: AppStateStatus) => {
      if (state === "active" && isOnline) {
        triggerSync();
        start();
      } else if (state === "background") {
        stop();
      }
    });
    return () => sub.remove();
  }, [isOnline]);
}
