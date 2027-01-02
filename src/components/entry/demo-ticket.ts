import { createDemoSeed, DEMO_STORAGE_KEY, normalizeDemoState } from "@/lib/demo-state/seed";
import { validateDemoState } from "@/lib/demo-state/store";
import { nextTicket, ticketCounts, type EntryTicket } from "@/lib/entry-ticket";

// Only loaded in demo builds. Do not initialize or mutate the demo store here.
export function readDemoTicket(): EntryTicket {
  const asOf = Date.now();
  let matches = createDemoSeed(asOf).matches;
  try {
    const raw = window.localStorage.getItem(DEMO_STORAGE_KEY);
    if (raw) {
      const state: unknown = JSON.parse(raw);
      if (validateDemoState(state)) matches = normalizeDemoState(state).matches;
    }
  } catch {
    // Storage can be unavailable. The rest of the demo uses the seed in this case.
  }
  return { asOf, access: "member", match: nextTicket(matches, asOf), counts: ticketCounts(matches, asOf) };
}
