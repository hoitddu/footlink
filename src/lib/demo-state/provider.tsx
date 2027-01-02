"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";

import { DEMO_STORAGE_KEY, createDemoSeed, normalizeDemoState } from "@/lib/demo-state/seed";
import {
  acceptParticipation as acceptParticipationState,
  cancelMatch as cancelMatchState,
  reopenMatch as reopenMatchState,
  requestCancellation as requestCancellationState,
  cancelEntireMatch as cancelEntireMatchState,
  sweepDemoLifecycle,
  cancelParticipationConfirmation as cancelParticipationConfirmationState,
  confirmParticipation as confirmParticipationState,
  createMatch as createMatchState,
  createResetState,
  dismissParticipationRequest as dismissParticipationRequestState,
  rejectParticipation as rejectParticipationState,
  submitParticipation as submitParticipationState,
  switchProfile as switchProfileState,
  updateCurrentProfile as updateCurrentProfileState,
  validateDemoState,
  markNotificationsRead as markNotificationsReadState,
  withdrawParticipation as withdrawParticipationState,
} from "@/lib/demo-state/store";
import { nextLifecycleChange } from "@/lib/lifecycle";
import type { DemoAppActions, DemoAppState, Profile } from "@/lib/types";

type DemoAppContextValue = {
  state: DemoAppState;
  actions: DemoAppActions;
  currentProfile?: Profile;
  hydrated: boolean;
};

const DemoAppContext = createContext<DemoAppContextValue | null>(null);

function serializeDemoState(state: DemoAppState) {
  return JSON.stringify(state);
}

export function DemoAppProvider({
  children,
  initialState,
}: {
  children: React.ReactNode;
  initialState?: DemoAppState;
}) {
  const [state, setState] = useState<DemoAppState>(() => initialState ?? createDemoSeed());
  // Actions return their new record synchronously. React can defer or replay state updaters,
  // so compute each transition exactly once against the latest in-memory snapshot.
  const latest = useRef(state);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    // Hydrate after the server snapshot is mounted. React Strict Mode may
    // dispose this mount before the browser read runs.
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      try {
        const rawState = window.localStorage.getItem(DEMO_STORAGE_KEY);
        const parsed: unknown = rawState ? JSON.parse(rawState) : null;
        if (parsed && validateDemoState(parsed)) {
          const normalized = normalizeDemoState(parsed);
          if (serializeDemoState(normalized) !== serializeDemoState(latest.current)) {
            latest.current = normalized;
            setState(normalized);
          }
        }
      } catch {
        // Keep the server seed if storage is missing or corrupted.
      } finally {
        setHydrated(true);
      }
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!hydrated) {
      return;
    }

    try {
      window.localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Continue this demo in memory if the browser blocks local storage.
    }
  }, [hydrated, state]);

  useEffect(() => {
    if (!hydrated) return;
    function refresh() {
      const next = sweepDemoLifecycle(latest.current, Date.now());
      if (next !== latest.current) {
        latest.current = next;
        setState(next);
      }
    }
    const next = nextLifecycleChange(state, Date.now());
    const timer = window.setTimeout(refresh, 0);
    const deadline = Number.isFinite(next)
      ? window.setTimeout(refresh, Math.max(0, next - Date.now() + 1)) : null;
    window.addEventListener("focus", refresh);
    return () => {
      window.clearTimeout(timer);
      if (deadline !== null) window.clearTimeout(deadline);
      window.removeEventListener("focus", refresh);
    };
  }, [state, hydrated]);

  const actions = useMemo<DemoAppActions>(
    () => {
      function commit(next: DemoAppState) {
        latest.current = next;
        setState(next);
      }

      return {
        switchProfile(profileId) {
          commit(switchProfileState(latest.current, profileId));
        },
        updateCurrentProfile(updates) {
          commit(updateCurrentProfileState(latest.current, updates));
        },
        createMatch(input, edit) {
          const result = createMatchState(latest.current, input, edit);
          commit(result.state);
          return result.match;
        },
        requestCancellation(requestId) {
          const result = requestCancellationState(latest.current, requestId);
          commit(result.state);
          return result.request;
        },
        cancelEntireMatch(matchId) {
          const result = cancelEntireMatchState(latest.current, matchId);
          commit(result.state);
          return result.match;
        },
        reopenMatch(matchId) {
          const result = reopenMatchState(latest.current, matchId);
          commit(result.state);
          return result.match;
        },
        cancelMatch(matchId) {
          const result = cancelMatchState(latest.current, matchId);
          commit(result.state);
          return result.match;
        },
        submitParticipation(input) {
          const result = submitParticipationState(latest.current, input);
          commit(result.state);
          return result.request;
        },
        acceptParticipation(requestId, hostNote) {
          const result = acceptParticipationState(latest.current, requestId, hostNote);
          commit(result.state);
          return result.request;
        },
        confirmParticipation(requestId, hostNote) {
          const result = confirmParticipationState(latest.current, requestId, hostNote);
          commit(result.state);
          return result.request;
        },
        cancelParticipationConfirmation(requestId, hostNote) {
          const result = cancelParticipationConfirmationState(latest.current, requestId, hostNote);
          commit(result.state);
          return result.request;
        },
        rejectParticipation(requestId, hostNote) {
          const result = rejectParticipationState(latest.current, requestId, hostNote);
          commit(result.state);
          return result.request;
        },
        withdrawParticipation(requestId) {
          const result = withdrawParticipationState(latest.current, requestId);
          commit(result.state);
          return result.request;
        },
        dismissParticipationRequest(requestId) {
          commit(dismissParticipationRequestState(latest.current, requestId));
        },
        markNotificationsRead(notificationIds) {
          commit(markNotificationsReadState(latest.current, notificationIds));
        },
        resetDemoState() {
          try {
            window.localStorage.removeItem(DEMO_STORAGE_KEY);
          } catch {
            // A reset still works in memory.
          }
          commit(createResetState());
        },
      };
    },
    [],
  );

  const value = useMemo(
    () => ({
      state,
      actions,
      currentProfile: state.profiles.find((profile) => profile.id === state.currentProfileId),
      hydrated,
    }),
    [actions, hydrated, state],
  );

  return <DemoAppContext.Provider value={value}>{children}</DemoAppContext.Provider>;
}

export function useDemoApp() {
  const context = useContext(DemoAppContext);

  if (!context) {
    throw new Error("useDemoApp must be used within DemoAppProvider");
  }

  return context;
}
