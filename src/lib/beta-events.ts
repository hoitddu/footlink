"use client";

import { getAppDataSource } from "@/lib/app-config";
import { createBrowserSupabaseClient } from "@/lib/supabase/browser";

export async function trackBeta(event: string, matchId?: string, reason?: string): Promise<boolean> {
  if (getAppDataSource() !== "supabase" || typeof window === "undefined") return false;
  try {
    const client = createBrowserSupabaseClient();
    // Avoid issuing guest analytics calls. The RPC independently checks membership.
    const { data: session } = await client.auth.getSession();
    if (!session.session) return false;
    const { data, error } = await client.rpc("beta_event", {
      p_event: event, p_match_id: matchId ?? null, p_reason: reason ?? null,
    });
    return !error && data === true;
  } catch {
    return false;
  }
}

// Separate, optional aggregate totals. Don't pass user credentials or browser URLs.
export function countDiscovery(step: "entry" | "closed" | "detail" | "shared" | "start" | "blocked") {
  if (process.env.NEXT_PUBLIC_FOOTLINK_AGGREGATES !== "true" || getAppDataSource()!=="supabase" ||
      typeof window === "undefined" || navigator.doNotTrack==="1") return;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!url || !key || typeof AbortSignal === "undefined" || typeof AbortSignal.timeout !== "function") return;
  void fetch(url+"/rest/v1/rpc/count_discovery",{
    method:"POST",credentials:"omit",referrerPolicy:"no-referrer",redirect:"error",
    headers: { apikey:key,"Content-Type":"application/json",...(key.startsWith("eyJ") ? {Authorization:"Bearer "+key}:{}) },
    body:JSON.stringify({p_step:step}),signal:AbortSignal.timeout(3000),
  }).catch(()=>undefined);
}
