"use server";

import { isDemoDataSource } from "@/lib/app-config";
import { createServerSupabaseClient, getServerAuthUser } from "@/lib/supabase/server";

export async function changeAlertPreference(owner: string, enabled: boolean) {
  if (isDemoDataSource() || typeof enabled !== "boolean" || !owner ||
      (enabled && process.env.FOOTLINK_EMAIL_OPT_IN !== "ready") ||
      (await getServerAuthUser())?.id !== owner) return false;
  const client = await createServerSupabaseClient();
  const { error, data } = await client.rpc("beta_alert_preference", { p_enabled: enabled });
  return !error && data === enabled;
}

export async function acknowledgeAlert(id: string) {
  if (isDemoDataSource() || typeof id !== "string" || !id) return false;
  const client = await createServerSupabaseClient();
  const { error, data } = await client.rpc("beta_ack_alert", { p_id: id });
  return !error && data === true;
}
