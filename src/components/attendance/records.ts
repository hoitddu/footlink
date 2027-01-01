import { isResolution, type RefundStatus } from "@/lib/refund";
import { assertDatabaseId } from "@/lib/listing-validation";

export const outcomes = { attended: "출석", no_show: "무단 불참", cancelled: "취소" };
export type Outcome = keyof typeof outcomes;
export type Attendance = {
  match_id: string;
  title: string;
  start_at: string;
  request_id: string;
  nickname: string;
  confirmed: boolean;
  disputed?: boolean;
  version: number;
  outcome: Outcome | null;
  refunded: boolean | null;
  cancellation_requested_at?: string | null;
  prepaid?: boolean;
  can_edit_attendance?: boolean;
  refund_status?: RefundStatus | null;
};

function isOutcome(value: unknown): value is Outcome {
  return value === "attended" || value === "no_show" || value === "cancelled";
}

export function validRecord(outcome: unknown, refunded: unknown) {
  return isOutcome(outcome) && (refunded === null || (outcome !== "attended" && typeof refunded === "boolean"));
}

export function parseRecords(data: unknown, now = Date.now()): Attendance[] {
  if (!Array.isArray(data)) throw new Error("INVALID_LIST");
  const seen = new Set<string>();
  return data.map(({ match_id, title, start_at, request_id, nickname, confirmed, outcome, refunded,
    cancellation_requested_at, prepaid, can_edit_attendance, refund_status, version, disputed }) => {
    assertDatabaseId(match_id);
    assertDatabaseId(request_id);
    if (seen.has(request_id) || typeof title !== "string" || typeof nickname !== "string" ||
        !Number.isSafeInteger(version) || version <= 0 || (disputed !== undefined && typeof disputed !== "boolean") ||
        typeof start_at !== "string" || !(Date.parse(start_at) < now) ||
        (cancellation_requested_at != null && (!confirmed || typeof cancellation_requested_at !== "string" ||
          !(Date.parse(cancellation_requested_at) < Date.parse(start_at)))) ||
        (can_edit_attendance !== undefined && typeof can_edit_attendance !== "boolean") ||
        (prepaid !== undefined && typeof prepaid !== "boolean") ||
        (refund_status != null && refund_status !== "unknown" && !isResolution(refund_status)) ||
        typeof confirmed !== "boolean" || (!confirmed && outcome !== "cancelled") ||
        (!(outcome === null && refunded === null) && !validRecord(outcome, refunded))) {
      throw new Error("INVALID_RECORD");
    }
    seen.add(request_id);
    // Never serialize additional RPC fields into the client component.
    return { match_id, title, start_at, request_id, nickname, confirmed, outcome, refunded,
      cancellation_requested_at, prepaid, can_edit_attendance, refund_status, version, disputed };
  });
}

export function attendanceSummary(records: Pick<Attendance, "outcome" | "cancellation_requested_at" | "disputed">[]) {
  // Even a disputed older no-show cannot count before the request is settled.
  const rows = records.filter((row) => !row.cancellation_requested_at && !row.disputed);
  const attended = rows.filter((row) => row.outcome === "attended").length;
  const known = attended + rows.filter((row) => row.outcome === "no_show").length;
  const cancelled = rows.filter((row) => row.outcome === "cancelled").length;
  return { attended, known, cancelled, pending: rows.length - known - cancelled };
}
