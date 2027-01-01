"use client";

import type { DemoAppState } from "@/lib/types";

let revision = 0;
const DEFAULT_MAX_AGE_MS = 15_000;

type SnapshotEnvelope = {
  snapshot: DemoAppState;
  cachedAt: number;
};

let memoryEnvelope: SnapshotEnvelope | null = null;
let inFlightSnapshotPromise: Promise<DemoAppState> | null = null;

function isFresh(envelope: SnapshotEnvelope | null, maxAgeMs: number) {
  return Boolean(envelope && Date.now() - envelope.cachedAt <= maxAgeMs);
}

function writeEnvelope(snapshot: DemoAppState) {
  const envelope = {
    snapshot,
    cachedAt: Date.now(),
  };

  memoryEnvelope = snapshot.participationRequests.some((request) => request.contact_released || request.accepted_contact_link)
    ? null : envelope;
  revision++;

  return snapshot;
}

export function getCachedActivitySnapshot(maxAgeMs = DEFAULT_MAX_AGE_MS) {
  if (isFresh(memoryEnvelope, maxAgeMs)) {
    return memoryEnvelope?.snapshot ?? null;
  }

  return null;
}

export async function fetchActivitySnapshot({
  force = false,
}: {
  force?: boolean;
} = {}) {
  if (!force) {
    const cached = getCachedActivitySnapshot();

    if (cached) {
      return cached;
    }
  }

  if (!force && inFlightSnapshotPromise) {
    return inFlightSnapshotPromise;
  }

  const sequence = ++revision;
  const request = fetch(`/api/activity-snapshot${force ? "?force=1" : ""}`, {
    cache: "no-store",
  })
    .then(async (response) => {
      if (!response.ok) {
        throw new Error("ACTIVITY_SNAPSHOT_FAILED");
      }

      const snapshot = (await response.json()) as DemoAppState;
      return sequence === revision ? writeEnvelope(snapshot) : memoryEnvelope?.snapshot ?? snapshot;
    });

  if (force) {
    return request;
  }

  inFlightSnapshotPromise = request.finally(() => {
    inFlightSnapshotPromise = null;
  });

  return inFlightSnapshotPromise;
}

export async function warmActivitySnapshot(maxAgeMs = DEFAULT_MAX_AGE_MS) {
  const cached = getCachedActivitySnapshot(maxAgeMs);

  if (cached) {
    return cached;
  }

  return fetchActivitySnapshot();
}

export function primeActivitySnapshot(snapshot: DemoAppState) {
  return writeEnvelope(snapshot);
}
