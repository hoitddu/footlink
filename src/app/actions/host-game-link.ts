"use server";

import { getEnrollmentAction } from "@/app/actions/account";
import { getAppDataSource } from "@/lib/app-config";
import { assertDatabaseId } from "@/lib/listing-validation";
import { socialOrigin, socialProviders } from "@/lib/social-config";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { publicPolicy } from "@/lib/support-email";

export type HostLinkAction = "status" | "create" | "revoke";
export type HostLinkResult =
  | { status: "error"; message: string; canStop: boolean }
  | { status: "revoked" }
  | { status: "inactive"; capacity: number; joined: number }
  | { status: "active"; capacity: number; joined: number; expiresAt: string }
  | { status: "created"; capacity: number; joined: number; expiresAt: string; url: string };

const messages = {
  forbidden: "경기를 등록한 총무 계정으로 로그인해 주세요.",
  unavailable: "경기 보류, 모집 마감 또는 이용 제한으로 초대할 수 없어요.",
  closed: "지금은 신규 회원 초대가 닫혀 있어요. 기존 회원에게는 경기 링크를 공유하세요.",
  full: "가입 회원과 기존 초대 예약으로 전체 정원이 찼어요.",
  limit: "이 경기의 초대 한도 또는 총무의 최근 24시간 가입 한도에 도달했어요.",
  invalid: "경기를 다시 선택해 주세요.",
};
const failure = (message: string, canStop = false): HostLinkResult => ({ status:"error", message, canStop });
const uncertain = "처리 결과를 확인하지 못했어요. 다시 조회한 뒤 재발급 여부를 결정하세요.";

export async function hostGameLink(matchId: string, action: HostLinkAction): Promise<HostLinkResult> {
  if (getAppDataSource() !== "supabase" || !["status","create","revoke"].includes(action)) {
    return failure(messages.invalid);
  }
  try { assertDatabaseId(matchId); } catch { return failure(messages.invalid); }
  const origin = socialOrigin();
  if (action !== "revoke" && (!origin || !socialProviders().length || !publicPolicy(process.env))) {
    return failure("간편 로그인과 공개 안내 설정을 마친 뒤 초대할 수 있어요.", true);
  }
  try {
    const account = await getEnrollmentAction();
    if (!account.ownerId || account.suspended || (!account.enrolled && !(action === "revoke" && account.operator))) {
      return failure(messages.forbidden);
    }
    // The RPC verifies the current session, ownership, launch gates and game again under lock.
    const client = await createServerSupabaseClient();
    const { data, error } = await client.rpc("host_game_link", { p_action:action, p_match:matchId })
      .abortSignal(AbortSignal.timeout(8000));
    if (error) return error.message === "RATE_LIMIT_HOUR"
      ? failure("시간당 가입 링크 발급 한도에 도달했어요. 잠시 후 다시 시도하세요.", true) : failure(uncertain);
    if (!data || typeof data.status !== "string") return failure(uncertain);
    if (Object.hasOwn(messages, data.status)) {
      return failure(messages[data.status as keyof typeof messages], !["forbidden","invalid"].includes(data.status));
    }
    if (data.matchId !== matchId.toLowerCase()) return failure(uncertain);
    if (action === "revoke") return data.status === "revoked" ? { status:"revoked" } : failure(uncertain);
    // Only a fresh creation may include a bearer. Never forward the raw RPC payload.
    const { capacity, joined } = data;
    if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 10 ||
        !Number.isSafeInteger(joined) || joined < 0 || joined >= capacity) return failure(uncertain);
    if (action === "status" && data.status === "inactive") return { status:"inactive", capacity, joined };
    const time = typeof data.expiresAt === "string" ? Date.parse(data.expiresAt) : NaN;
    if (!Number.isFinite(time) || time <= Date.now() || time > Date.now()+48*3600000+60000) return failure(uncertain);
    const expiresAt = new Date(time).toISOString();
    if (action === "status" && data.status === "active") return { status:"active", capacity, joined, expiresAt };
    if (origin && action === "create" && data.status === "created" && typeof data.token === "string" &&
        /^[a-f0-9]{64}$/.test(data.token)) {
      return { status:"created", capacity, joined, expiresAt, url:origin+"/join#"+data.token };
    }
    return failure(uncertain);
  } catch { return failure(uncertain); }
}
