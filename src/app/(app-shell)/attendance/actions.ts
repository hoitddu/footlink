"use server";

import { validRecord, type Outcome } from "@/components/attendance/records";
import { getAppDataSource } from "@/lib/app-config";
import { assertDatabaseId } from "@/lib/listing-validation";
import { createServerSupabaseClient, getServerAuthUser } from "@/lib/supabase/server";

export async function recordAttendance(requestId: string, outcome: Outcome, refunded: boolean | null) {
  try {
    if (getAppDataSource() !== "supabase" || !validRecord(outcome, refunded)) return false;
    assertDatabaseId(requestId);
    if (!await getServerAuthUser()) return false;
    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase.rpc("beta_record_attendance", {
      p_request_id: requestId,
      p_outcome: outcome,
      p_refunded: refunded,
    }).abortSignal(AbortSignal.timeout(5000));
    return !error && data === true;
  } catch {
    return false;
  }
}
