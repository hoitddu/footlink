"use server";
import { getAppDataSource } from "@/lib/app-config";
import { createPublicServerSupabaseClient, createServerSupabaseClient } from "@/lib/supabase/server";

const counters = ["link", "login", "form", "closed", "lookup_error", "login_error",
  "signup_error", "screen_error", "request_error", "publish_error", "feedback_join","feedback_account","feedback_screen"] as const;

export async function launchSnapshot() {
  if (getAppDataSource() !== "supabase") return null;
  try {
    const {data, error} = await (await createServerSupabaseClient()).rpc("launch_snapshot")
      .abortSignal(AbortSignal.timeout(5000));
    if (error || !data || typeof data.open !== "boolean" || typeof data.recruiting !== "boolean" ||
        !Number.isSafeInteger(data.critical) || !Number.isSafeInteger(data.signups) ||
        !Number.isFinite(Date.parse(data.at)) || !data.signals || typeof data.signals !== "object") return null;
    const signals = {} as Record<typeof counters[number], number>;
    for (const k of counters) {
      const n = data.signals[k] ?? 0;
      if (!Number.isSafeInteger(n) || n < 0) return null;
      signals[k] = n;
    }
    return {
      at: new Date(data.at).toISOString(), open: Boolean(data.open), recruiting: Boolean(data.recruiting),
      critical: Number(data.critical), signups: Number(data.signups), signals,
    };
  } catch { return null; }
}

export async function reportTrouble(area: "join" | "account" | "screen") {
  if (getAppDataSource() !== "supabase" || typeof area !== "string" || !["join","account","screen"].includes(area)) return false;
  try {
    const {data, error} = await createPublicServerSupabaseClient().rpc("launch_signal", {p_step:"feedback_"+area})
      .abortSignal(AbortSignal.timeout(4000));
    return !error && data === true;
  } catch { return false; }
}
