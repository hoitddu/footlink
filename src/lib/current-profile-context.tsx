"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import type { Profile } from "@/lib/types";
import {
  fetchCurrentProfile,
  primeCurrentProfile,
  subscribeCurrentProfile,
  watchAccountChanges,
} from "@/lib/current-profile-client";

type CurrentProfileContextValue = {
  profile: Profile | null;
  ready: boolean;
  failed: boolean;
  refresh: (options?: { force?: boolean }) => Promise<Profile | null>;
  setProfile: (profile: Profile | null) => void;
};

const CurrentProfileContext = createContext<CurrentProfileContextValue>({
  profile: null,
  ready: false,
  failed: false,
  refresh: async () => null,
  setProfile: () => {},
});

export function CurrentProfileProvider({
  value,
  children,
}: {
  value?: Profile | null;
  children: ReactNode;
}) {
  const [profile, setProfileState] = useState<Profile | null>(value ?? null);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(value !== undefined);

  useEffect(() => {
    // Drop sensitive session caches written by older builds. Storage may be disabled.
    try {
      window.sessionStorage.removeItem("footlink.current-profile.v1");
      window.sessionStorage.removeItem("footlink:activity-snapshot");
    } catch {
      // This application only caches these responses in memory.
    }
    const unsubscribe = subscribeCurrentProfile((nextProfile) => {
      setProfileState(nextProfile);
      setFailed(false);
      setReady(true);
    });

    const stopWatching = watchAccountChanges();
    return () => {
      unsubscribe();
      stopWatching();
    };
  }, []);

  useEffect(() => {
    if (ready) {
      return;
    }

    let cancelled = false;

    void fetchCurrentProfile()
      .then((nextProfile) => {
        if (cancelled) {
          return;
        }

        setProfileState(nextProfile);
        setReady(true);
      })
      .catch(() => {
        if (cancelled) {
          return;
        }

        setProfileState(null);
        setFailed(true);
        setReady(true);
      });

    return () => {
      cancelled = true;
    };
  }, [ready]);

  const contextValue = useMemo<CurrentProfileContextValue>(
    () => ({
      profile,
      ready,
      failed,
      refresh: async (options) => {
        const nextProfile = await fetchCurrentProfile({ force: options?.force });
        setProfileState(nextProfile);
        setReady(true);
        return nextProfile;
      },
      setProfile: (nextProfile) => {
        primeCurrentProfile(nextProfile);
        setProfileState(nextProfile);
        setReady(true);
      },
    }),
    [profile, ready, failed],
  );

  return (
    <CurrentProfileContext.Provider value={contextValue}>
      {children}
    </CurrentProfileContext.Provider>
  );
}

/**
 * Client-side hook for reading the profile that the app-shell layout fetched
 * once per request. Lets client components access the viewer without a
 * round-trip to Supabase.
 */
export function useCurrentProfile() {
  return useContext(CurrentProfileContext).profile;
}

export function useCurrentProfileState() {
  return useContext(CurrentProfileContext);
}
