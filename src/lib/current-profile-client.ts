"use client";

import { accountReturn } from "@/lib/account-return";
import type { Profile } from "@/lib/types";
import { getBrowserCurrentProfile } from "@/lib/supabase/browser";

const EVENT_NAME = "footlink:current-profile";

let cachedCurrentProfile: Profile | null | undefined;
let inflightCurrentProfile: Promise<Profile | null> | null = null;

function broadcastCurrentProfile(profile: Profile | null) {
  if (typeof window === "undefined") {
    return;
  }

  window.dispatchEvent(new CustomEvent<Profile | null>(EVENT_NAME, { detail: profile }));
}

export function getCachedCurrentProfile() {
  return cachedCurrentProfile;
}

export function primeCurrentProfile(profile: Profile | null) {
  inflightCurrentProfile = null;
  cachedCurrentProfile = profile;
  broadcastCurrentProfile(profile);
}

export function clearCurrentProfileCache() {
  inflightCurrentProfile = null;
  cachedCurrentProfile = undefined;
  broadcastCurrentProfile(null);
}

export async function fetchCurrentProfile({ force = false }: { force?: boolean } = {}) {
  const cached = force ? undefined : getCachedCurrentProfile();

  if (!force && cached !== undefined) {
    return cached;
  }

  if (inflightCurrentProfile) {
    return inflightCurrentProfile;
  }

  const request: Promise<Profile | null> = getBrowserCurrentProfile()
    .then((profile) => {
      // A save or account change supersedes any read that started before it.
      if (inflightCurrentProfile !== request) return cachedCurrentProfile ?? null;
      primeCurrentProfile(profile);
      return profile;
    })
    .finally(() => {
      if (inflightCurrentProfile === request) inflightCurrentProfile = null;
    });
  inflightCurrentProfile = request;

  return inflightCurrentProfile;
}

export function warmCurrentProfile() {
  return fetchCurrentProfile().catch(() => null);
}

export function subscribeCurrentProfile(listener: (profile: Profile | null) => void) {
  if (typeof window === "undefined") {
    return () => {};
  }

  const handleChange = (event: Event) => {
    const customEvent = event as CustomEvent<Profile | null>;
    listener(customEvent.detail ?? null);
  };

  window.addEventListener(EVENT_NAME, handleChange as EventListener);

  return () => {
    window.removeEventListener(EVENT_NAME, handleChange as EventListener);
  };
}

// Discard the router and in-memory activity snapshots on every identity change.
// Other tabs receive only a reload signal, never an account identifier or token.
const ACCOUNT_CHANGE = "footlink:account-change";
// Separate BroadcastChannel instances in the same tab receive each other's messages.
// Keep its own listener from racing the return to the original match after OTP.
let navigatingAfterAuth = false;

export function reloadAccount(returnTo?: string) {
  navigatingAfterAuth = true;
  clearCurrentProfileCache();
  try {
    if (typeof BroadcastChannel === "function") {
      const channel = new BroadcastChannel(ACCOUNT_CHANGE);
      channel.postMessage("reload");
      channel.close();
    } else {
      window.localStorage.setItem(ACCOUNT_CHANGE, String(Date.now()));
    }
  } catch {
    // Cookie-only browsers can still refresh this tab.
  }
  window.location.replace(accountReturn(returnTo));
}

export function watchAccountChanges() {
  function onStorage(event: StorageEvent) {
    if (event.key === ACCOUNT_CHANGE) window.location.reload();
  }
  function onPageShow(event: PageTransitionEvent) {
    if (event.persisted) window.location.reload();
  }
  let channel: BroadcastChannel | undefined;
  if (typeof BroadcastChannel === "function") {
    try {
      channel = new BroadcastChannel(ACCOUNT_CHANGE);
      channel.onmessage = () => { if (!navigatingAfterAuth) window.location.reload(); };
    } catch {
      // Browser privacy settings may disable cross-tab messaging.
    }
  }
  window.addEventListener("storage", onStorage);
  window.addEventListener("pageshow", onPageShow);
  return () => {
    channel?.close();
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("pageshow", onPageShow);
  };
}
