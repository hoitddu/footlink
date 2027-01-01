"use server";

import { revalidatePath } from "next/cache";
import { validEvidence } from "@/lib/beta-safety";
import { isResolution, type Resolution } from "@/lib/refund";
import { validRecord, type Outcome } from "@/components/attendance/records";
import { getAppDataSource } from "@/lib/app-config";
import { assertDatabaseId } from "@/lib/listing-validation";
import { createServerSupabaseClient, getServerAuthUser } from "@/lib/supabase/server";

export async function recordAttendance(requestId: string, outcome: Outcome, refunded: boolean | null, version: number) {
  try {
    if (getAppDataSource() !== "supabase" || !validRecord(outcome, refunded)) return false;
    if (!Number.isSafeInteger(version) || version < 1) return false;
    assertDatabaseId(requestId);
    if (!await getServerAuthUser()) return false;
    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase.rpc("beta_record_attendance", {
      p_version: version, p_request_id: requestId,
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
export async function recordRefund(requestId: string, resolution: Resolution, version: number) {
  try {
    if (getAppDataSource() !== "supabase" || !isResolution(resolution)) return false;
    if (!Number.isSafeInteger(version) || version < 1) return false;
    assertDatabaseId(requestId);
    if (!await getServerAuthUser()) return false;
    const { data, error } = await (await createServerSupabaseClient()).rpc("beta_resolve_refund", {
      p_version: version, p_request_id: requestId, p_resolution: resolution,
    }).abortSignal(AbortSignal.timeout(5000));
    if (error || data !== true) return false;
    revalidatePath("/ops");
    revalidatePath("/attendance");
    return true;
  } catch {
    return false;
  }
}

export async function disputeAttendance(requestId: string, note: string) {
  try {
    if (getAppDataSource() !== "supabase" || typeof note !== "string" || !validEvidence(note,500)) return false;
    assertDatabaseId(requestId);
    if (!await getServerAuthUser()) return false;
    const { data, error } = await (await createServerSupabaseClient()).rpc("dispute_attendance", {
      p_request_id: requestId, p_note: note.trim(),
    }).abortSignal(AbortSignal.timeout(5000));
    if (error || typeof data !== "string") return false;
    revalidatePath("/attendance");
    revalidatePath("/ops");
    revalidatePath("/safety");
    return true;
  } catch {
    return false;
  }
}
