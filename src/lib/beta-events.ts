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
