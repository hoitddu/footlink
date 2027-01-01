"use client";

import { useEffect } from "react";

export const refreshEvent = "footlink:refresh";

// No background jobs or subscriptions. Tab returns and touch refreshes may coincide.
export function useVisibleRefresh(refresh: () => void, enabled = true, interval = 30_000) {
  useEffect(() => {
    if (!enabled) return;
    let last = Date.now();
    function run() {
      if (document.visibilityState !== "visible" || !navigator.onLine) return;
      last = Date.now();
      refresh();
    }
    function onReturn() {
      if (Date.now() - last > 750) run();
    }
    function tick() {
      if (Date.now() - last >= interval - 1000) run();
    }
    const timer = window.setInterval(tick, interval);
    window.addEventListener("focus", onReturn);
    window.addEventListener("online", run);
    window.addEventListener("pageshow", onReturn);
    window.addEventListener(refreshEvent, run);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onReturn);
      window.removeEventListener("online", run);
      window.removeEventListener("pageshow", onReturn);
      window.removeEventListener(refreshEvent, run);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [enabled, interval, refresh]);
}
