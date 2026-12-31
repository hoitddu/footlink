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
  outcome: Outcome | null;
  refunded: boolean | null;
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
  return data.map(({ match_id, title, start_at, request_id, nickname, confirmed, outcome, refunded }) => {
    assertDatabaseId(match_id);
    assertDatabaseId(request_id);
    if (seen.has(request_id) || typeof title !== "string" || typeof nickname !== "string" ||
        typeof start_at !== "string" || !(Date.parse(start_at) < now) ||
        typeof confirmed !== "boolean" || (!confirmed && outcome !== "cancelled") ||
        (!(outcome === null && refunded === null) && !validRecord(outcome, refunded))) {
      throw new Error("INVALID_RECORD");
    }
    seen.add(request_id);
    // Never serialize additional RPC fields into the client component.
    return { match_id, title, start_at, request_id, nickname, confirmed, outcome, refunded };
  });
}

export function attendanceSummary(rows: Pick<Attendance, "outcome">[]) {
  const attended = rows.filter((row) => row.outcome === "attended").length;
  const known = attended + rows.filter((row) => row.outcome === "no_show").length;
  const cancelled = rows.filter((row) => row.outcome === "cancelled").length;
  return { attended, known, cancelled, pending: rows.length - known - cancelled };
}
