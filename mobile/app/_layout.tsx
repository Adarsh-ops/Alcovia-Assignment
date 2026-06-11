import "react-native-get-random-values";
import { useEffect } from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { initLocalDb } from "../src/db/localDb";
import { useAppStore } from "../src/store/appStore";
import { useSyncInterval } from "../src/hooks/useSyncInterval";

function AppInit() {
  const loadAll = useAppStore((s) => s.loadAll);
  useSyncInterval();
  useEffect(() => {
    initLocalDb();
    loadAll();
  }, []);
  return null;
}

export default function RootLayout() {
  return (
    <>
      <StatusBar style="light" />
      <AppInit />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: "#0F0F14" },
          headerTintColor: "#E8E8F0",
          headerTitleStyle: { fontWeight: "700" },
          contentStyle: { backgroundColor: "#0F0F14" },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="session" options={{ title: "Focus Session", headerBackVisible: false }} />
        <Stack.Screen name="subject/[id]" options={{ title: "Subject" }} />
        <Stack.Screen name="dev" options={{ title: "Dev Panel" }} />
      </Stack>
    </>
  );
}
