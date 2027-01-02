import { DIRECT_CAPACITY } from "@/lib/beta-safety";
import { validGroupToken } from "@/lib/group-entry";
import { assertDatabaseId } from "@/lib/listing-validation";

export type HostLinkAction = "status" | "create" | "rotate" | "revoke";
type LinkSummary = { revision: string; capacity: number; joined: number; expiresAt: string; unreserved: number };
export type HostLinkResult =
  | { status: "error"; message: string; canStop: boolean }
  | { status: "operatorClosed" }
  | { status: "review"; version: number; title: string; address: string; schedule: string }
  | { status: "revoked" }
  | { status: "inactive"; unreserved: number }
  | ({ status: "active" } & LinkSummary)
  | ({ status: "created"; url: string } & LinkSummary);

export const linkMessages = {
  forbidden: "경기를 등록한 모집자 계정으로 로그인해 주세요.",
  unverified: "운영자의 대관 확인이 필요해요. 확인이 끝나면 초대할 수 있어요.",
  independent: "운영자의 대관 확인이 필요해요. 운영자가 여러 명이면 다른 운영자가 확인해야 해요.",
  unavailable: "오늘부터 7일 안에 열리는 수원 경기만 초대할 수 있어요. 모집 중인지, 남은 자리와 대관 상태도 확인해 주세요.",
  closed: "지금은 신규 회원 초대가 닫혀 있어요. 기존 회원에게는 경기 링크를 공유하세요.",
  full: "예약 가능한 신규 가입 인원이 0명이에요. 다른 초대가 만료되면 다시 확인해 주세요.",
  limit: "모집자 한 명이 동시에 사용할 수 있는 링크는 2개예요. 다른 경기의 링크를 중지하거나 만료 후 다시 시도하세요.",
  exists: "이미 발급된 링크가 있어요. 다시 조회한 뒤 재발급 여부를 결정하세요.",
  invalid: "경기와 신규 가입 인원을 확인해 주세요. 한 번에 1~10명을 선택할 수 있어요.",
  hourly: "재발급을 포함해 1시간에 5번까지 발급할 수 있어요. 잠시 후 다시 시도하세요.",
  uncertain: "처리 결과를 확인하지 못했어요. 다시 조회해 현재 링크 상태를 확인하세요.",
};

export function linkFailure(message: string = linkMessages.uncertain, canStop = false): HostLinkResult {
  return { status: "error", message, canStop };
}

export function validHostLimit(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= 10;
}

// Only the issuing request may receive a bearer. Never forward a raw RPC response.
export function readHostLink(
  data: Record<string, unknown> | null, action: HostLinkAction, matchId: string,
  limit: number, origin: string | null, now: number, priorRevision: string | null = null,
): HostLinkResult {
  if (!data || data.matchId !== matchId.toLowerCase() || typeof data.status !== "string") return linkFailure();
  const { status, available, capacity, joined } = data;
  if (status === "full" && validHostLimit(available)) {
    return linkFailure(`신규 가입 인원을 최대 ${available}명까지 선택할 수 있어요. 다시 조회해 인원을 조정하세요.`);
  }
  if (Object.hasOwn(linkMessages, status)) {
    return linkFailure(linkMessages[status as keyof typeof linkMessages]);
  }
  if (action === "revoke") return status === "revoked" ? { status: "revoked" } : linkFailure();
  if (status === "inactive" && action === "rotate") {
    return linkFailure("기존 링크가 만료됐거나 모두 사용됐어요. 다시 조회하고 새로 발급하세요.");
  }
  if (typeof available !== "number" || !Number.isSafeInteger(available) || available < 1 || available > DIRECT_CAPACITY) {
    return linkFailure();
  }
  if (status === "inactive" && action === "status") return { status: "inactive", unreserved: available };
  if (!validHostLimit(capacity) || typeof joined !== "number" ||
      !Number.isSafeInteger(joined) || joined < 0 || joined >= capacity) return linkFailure();
  // The RPC includes the current link's unused places in the budget for a rotation.
  const unreserved = available - (capacity - joined);
  const time = typeof data.expiresAt === "string" ? Date.parse(data.expiresAt) : NaN;
  if (unreserved < 0 || !Number.isFinite(time) || time <= now || time > now + 72 * 3600000 + 60000) {
    return linkFailure();
  }
  const revision = data.revision;
  if (typeof revision !== "string") return linkFailure();
  try { assertDatabaseId(revision); } catch { return linkFailure(); }
  if (action === "rotate" && (!priorRevision || revision.toLowerCase() === priorRevision.toLowerCase())) return linkFailure();
  const summary = { revision, capacity, joined, unreserved, expiresAt: new Date(time).toISOString() };
  if (action === "status" && status === "active") return { status: "active", ...summary };
  if ((action === "create" || action === "rotate") && status === "created" &&
      origin && capacity === limit && joined === 0 && validGroupToken(data.token)) {
    return { status: "created", ...summary, url: `${origin}/match/${data.matchId}#invite=${data.token}` };
  }
  return linkFailure();
}
