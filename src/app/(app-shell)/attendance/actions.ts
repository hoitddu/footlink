"use server";

import { revalidatePath } from "next/cache";
import { isResolution, type Resolution } from "@/lib/refund";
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
    if (error || data !== true) return false;
    revalidatePath("/ops");
    return true;
  } catch {
    return false;
  }
}

// A refund-only decision is independent of attendance, even beyond its edit window.
export async function recordRefund(requestId: string, resolution: Resolution) {
  try {
    if (getAppDataSource() !== "supabase" || !isResolution(resolution)) return false;
    assertDatabaseId(requestId);
    if (!await getServerAuthUser()) return false;
    const { data, error } = await (await createServerSupabaseClient()).rpc("beta_resolve_refund", {
      p_request_id: requestId, p_resolution: resolution,
    }).abortSignal(AbortSignal.timeout(5000));
    if (error || data !== true) return false;
    revalidatePath("/ops");
    revalidatePath("/attendance");
    return true;
  } catch {
    return false;
  }
}
