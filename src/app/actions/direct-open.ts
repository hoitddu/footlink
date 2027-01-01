"use server";

import { revalidatePath } from "next/cache";
import { getAppDataSource } from "@/lib/app-config";
import { DIRECT_CAPACITY, validEvidence } from "@/lib/beta-safety";
import { socialProviders } from "@/lib/social-config";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { publicPolicy } from "@/lib/support-email";

const errors: Record<string,string> = {
  OPERATOR_REQUIRED: "현재 운영자 세션을 확인해 주세요. 다시 로그인해야 할 수 있어요.",
  PAUSE_REQUIRED: "신규 초대를 중지한 뒤 다시 시도해 주세요.",
  LISTED_REQUIRED: "초대 관리에서 목록 기반 초대로 바꾼 뒤 필수 항목을 확인하세요.",
  BAD_EVIDENCE: "연락처와 링크를 제외한 승인 근거를 입력해 주세요.",
  BACKUP_REQUIRED: "이메일 인증을 마친 운영자가 필요해요.",
  GATE_INCOMPLETE: "필수 확인표와 미처리 중대 신고를 확인해 주세요.",
  CAPACITY: `회원 한도 ${DIRECT_CAPACITY}명에 도달했어요.`,
};
const unknown = "처리 결과를 확인할 수 없어요. 새로고침 후 운영 상태를 확인해 주세요.";

export async function directOpen(_previous: string, form: FormData): Promise<string> {
  if (getAppDataSource() !== "supabase" || !publicPolicy(process.env) || !socialProviders().length) {
    return "공개 안내와 간편 로그인 설정을 확인해 주세요.";
  }
  if (!(form instanceof FormData) || form.get("confirmed") !== "on") return "승인 내용을 확인해 주세요.";
  const proof = String(form.get("evidence") ?? "").trim();
  if (!validEvidence(proof,200)) return errors.BAD_EVIDENCE;
  try {
    // The database verifies the operator's live session, readiness, current staff,
    // pause and capacity under the same lock used by invitation redemptions.
    const { data, error } = await (await createServerSupabaseClient())
      .rpc("direct_open",{ p_evidence:proof }).abortSignal(AbortSignal.timeout(8000));
    if (error) return Object.hasOwn(errors,error.message) ? errors[error.message] : unknown;
    if (data !== true) return unknown;
    revalidatePath("/ops");
    return "";
  } catch {
    return unknown;
  }
}
