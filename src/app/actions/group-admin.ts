"use server";

import { revalidatePath } from "next/cache";
import { getAppDataSource } from "@/lib/app-config";
import { validGroupCapacity } from "@/lib/beta-safety";
import { assertDatabaseId } from "@/lib/listing-validation";
import { socialOrigin, socialProviders } from "@/lib/social-config";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { publicPolicy } from "@/lib/support-email";

export type GroupLink = {
  id: string; matchId: string | null; createdAt: string; expiresAt: string;
  revoked: boolean; capacity: number; joined: number; remaining: number;
};
export type NewInvitation = { url: string; link: GroupLink };
type Result = { ok: boolean; message: string; invitation?: NewInvitation };
const bad = (message: string): Result => ({ ok: false, message });
const uncertain = "처리 결과를 확인할 수 없어요. 새로고침 후 발급 내역을 확인하세요. 링크를 잃어버렸다면 사용을 중지한 뒤 다시 만드세요.";

const reasons: Record<string, string> = {
  OPERATOR_REQUIRED: "운영자 권한을 확인해 주세요.",
  CAPACITY: "초대할 수 있는 인원이 바뀌었어요. 남은 인원을 확인해 주세요.",
  GATE_INCOMPLETE: "출시 전 점검 결과와 미처리 중대 신고를 확인해 주세요.",
  BACKUP_REQUIRED: "단계별 초대에는 이메일 인증을 마친 운영자와 대체 담당자가 필요해요.",
  SUPPLY_INCOMPLETE: "모집자와 경기 수가 부족해요. 초대 관리에서 조건을 확인해 주세요.",
  STAGE_INCOMPLETE: "초대 관리에서 현재 참여 한도와 승인 상태를 확인해 주세요.",
  PILOT_MATCH_REQUIRED: "총무가 등록한 경기 중 대관 확인을 마치고 빈자리가 있는 경기를 선택하세요.",
  RATE_LIMIT_HOUR: "시간당 발급 한도에 도달했어요. 잠시 후 다시 시도해 주세요.",
};

// Only these fields may reach the operator list, even if the RPC later gains more fields.
function readLink(row: GroupLink): GroupLink {
  const { id, matchId, createdAt, expiresAt, revoked, capacity, joined, remaining } = row;
  assertDatabaseId(id);
  if (matchId !== null) assertDatabaseId(matchId);
  if (typeof createdAt !== "string" || !Number.isFinite(Date.parse(createdAt)) ||
      typeof expiresAt !== "string" || !Number.isFinite(Date.parse(expiresAt)) ||
      typeof revoked !== "boolean" || !validGroupCapacity(capacity) ||
      ![joined, remaining].every(Number.isSafeInteger) || joined < 0 || remaining < 0 || joined + remaining > capacity) {
    throw new Error("Invalid invite summary");
  }
  return { id, matchId, createdAt, expiresAt, revoked, capacity, joined, remaining };
}

export async function getGroupLinks(): Promise<GroupLink[] | null> {
  if (getAppDataSource() !== "supabase") return null;
  try {
    // The RPC checks the authenticated operator on every read and write.
    const { data, error } = await (await createServerSupabaseClient()).rpc("group_invite_control", {
      p_action: "list", p_limit: null, p_days: null, p_match: null, p_id: null,
    }).abortSignal(AbortSignal.timeout(4000));
    return error || !Array.isArray(data?.links) ? null : data.links.map(readLink);
  } catch {
    return null;
  }
}

export async function updateGroupLink(form: FormData): Promise<Result> {
  if (getAppDataSource() !== "supabase" || !(form instanceof FormData) || form.get("confirmed") !== "on") {
    return bad("처리 내용을 확인해 주세요.");
  }
  const action = form.get("action");
  if (action !== "create" && action !== "revoke") return bad("작업을 다시 선택해 주세요.");
  const create = action === "create";
  const origin = socialOrigin();
  if (create && (!publicPolicy(process.env) || !origin || !socialProviders().length)) {
    return bad("공개 안내와 간편 로그인 설정을 먼저 확인해 주세요.");
  }
  const limit = Number(form.get("limit"));
  const days = Number(form.get("days"));
  const matchId = create && form.get("match") ? String(form.get("match")) : null;
  const id = create ? null : String(form.get("id"));
  if (create && (!validGroupCapacity(limit) ||
                 !Number.isSafeInteger(days) || days < 1 || days > 7)) {
    return bad("초대 인원과 사용 기간을 확인해 주세요.");
  }
  try {
    if (matchId) assertDatabaseId(matchId);
    if (id !== null) assertDatabaseId(id);
  } catch {
    return bad("경기나 링크를 다시 선택해 주세요.");
  }
  try {
    const client = await createServerSupabaseClient();
    const { data: status, error: authError } = await client.rpc("beta_status").abortSignal(AbortSignal.timeout(4000));
    if (authError || status?.operator !== true || status.suspended) return bad(reasons.OPERATOR_REQUIRED);
    const { data, error } = await client.rpc("group_invite_control", {
      p_action: action, p_limit: create ? limit : null, p_days: create ? days : null, p_match: matchId, p_id: id,
    }).abortSignal(AbortSignal.timeout(8000));
    if (error) return bad(Object.hasOwn(reasons, error.message) ? reasons[error.message] : uncertain);
    revalidatePath("/ops");
    if (!Array.isArray(data?.links)) return bad(uncertain);
    if (!create) return { ok: true, message: "링크 사용을 중지했어요. 이미 가입한 회원은 계속 이용할 수 있어요." };
    const link = readLink(data.links[0]);
    if (link.matchId !== matchId || link.capacity !== limit || link.revoked ||
        typeof data.token !== "string" || !/^[a-f0-9]{64}$/.test(data.token)) return bad(uncertain);
    return {
      ok: true, message: "초대 링크를 만들었어요.",
      invitation: { link, url: origin + "/join#" + data.token },
    };
  } catch {
    return bad(uncertain);
  }
}
