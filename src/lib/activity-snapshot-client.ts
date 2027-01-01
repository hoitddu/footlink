"use client";

import type { DemoAppState } from "@/lib/types";

// Access may change between two visits even inside the same browser session.
// Read only on the active screen. Never reuse another account's browser snapshot.
export async function fetchActivitySnapshot(): Promise<DemoAppState> {
  const response = await fetch("/api/activity-snapshot?force=1", {
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error("ACTIVITY_SNAPSHOT_FAILED");
  return response.json();
}
