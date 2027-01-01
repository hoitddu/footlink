export const refundLabels = {
  unknown: "환불 미확인",
  pending: "환불 전",
  refunded: "환불 완료",
  not_required: "해당 없음",
} as const;
export type RefundStatus = keyof typeof refundLabels;
export type Resolution = Exclude<RefundStatus, "unknown">;

export function isResolution(value: unknown): value is Resolution {
  return value === "pending" || value === "refunded" || value === "not_required";
}

export function refundResolution(value: boolean | null): Resolution {
  return value === null ? "not_required" : value ? "refunded" : "pending";
}
