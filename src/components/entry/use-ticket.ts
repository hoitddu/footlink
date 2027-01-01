import { useEffect, useState } from "react";
import { isDemoDataSource } from "@/lib/app-config";
import type { EntryTicket } from "@/lib/entry-ticket";
import { KST_DAY_MS, kstStartOfDay } from "@/lib/kst";

type State = EntryTicket | "loading" | "error";

async function fetchTicket(signal: AbortSignal): Promise<EntryTicket> {
  if (isDemoDataSource()) return (await import("./demo-ticket")).readDemoTicket();
  const response = await fetch("/api/entry-ticket", { cache: "no-store", signal });
  if (!response.ok) throw new Error("TICKET_UNAVAILABLE");
  return response.json();
}

export function useTicket() {
  const [state, setState] = useState<State>("loading");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let timer: number | undefined;
    let request: AbortController | undefined;
    function refresh() {
      window.clearTimeout(timer);
      request?.abort();
      const current = new AbortController();
      request = current;
      setState("loading");
      timer = window.setTimeout(() => {
        current.abort();
        setState("error");
      }, 9000);
      void fetchTicket(current.signal).then(ticket => {
        if (current.signal.aborted) return;
        window.clearTimeout(timer);
        const midnight = kstStartOfDay(ticket.asOf) + KST_DAY_MS;
        const expiry = ticket.match ? Math.min(Date.parse(ticket.match.start_at), midnight) : midnight;
        setState(ticket);
        // Use server time, including on phones with an incorrect clock.
        timer = window.setTimeout(refresh, Math.max(1000, expiry - ticket.asOf));
      }).catch(() => {
        if (current.signal.aborted) return;
        window.clearTimeout(timer);
        setState("error");
      });
    }
    function resume() { if (!document.hidden) refresh(); }
    function restore(event: PageTransitionEvent) { if (event.persisted) resume(); }
    refresh();
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pageshow", restore);
    window.addEventListener("online", resume);
    return () => {
      request?.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pageshow", restore);
      window.removeEventListener("online", resume);
    };
  }, [attempt]);
  return { state, retry: () => setAttempt(value => value + 1) };
}
