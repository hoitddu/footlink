"use client";
import { getAppDataSource } from "@/lib/app-config";

export type LaunchStep = "link" | "login" | "form" | "closed" | "lookup_error" | "login_error"
  | "signup_error" | "screen_error" | "request_error" | "publish_error";

// Optional counters only. No URL, OAuth parameters, token, session, ID, error text or freeform input.
export function signalLaunch(step: LaunchStep) {
  if (process.env.NEXT_PUBLIC_FOOTLINK_AGGREGATES !== "true" || getAppDataSource() !== "supabase" ||
      typeof window === "undefined" || navigator.doNotTrack === "1") return;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!url || !key) return;
  try {
    void fetch(url + "/rest/v1/rpc/launch_signal", {
      method: "POST", credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", keepalive: true,
      headers: { apikey: key, "Content-Type": "application/json", ...(key.startsWith("eyJ") ? {Authorization:"Bearer "+key} : {}) },
      body: JSON.stringify({p_step:step}), signal: AbortSignal.timeout(3000),
    }).catch(() => undefined);
  } catch { /* Telemetry must never block the product. */ }
}
