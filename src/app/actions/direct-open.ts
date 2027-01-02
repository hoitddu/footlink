"use server";

import { revalidatePath } from "next/cache";
import { getAppDataSource } from "@/lib/app-config";
import { DIRECT_CAPACITY } from "@/lib/beta-safety";
import { isLaunchReady } from "@/lib/launch-checks";
import { loadLaunchReadiness } from "@/lib/launch-readiness-server";
import { createServerSupabaseClient } from "@/lib/supabase/server";

const errors: Record<string,string> = {
  OPERATOR_REQUIRED: "현재 운영자 세션을 확인해 주세요. 다시 로그인해야 할 수 있어요.",
  PAUSE_REQUIRED: "신규 가입이 이미 열려 있거나 초대 예약이 남아 있어요. 운영 상태를 확인해 주세요.",
  LISTED_REQUIRED: "초대 관리에서 목록 기반 초대로 바꾼 뒤 필수 항목을 확인하세요.",
  BACKUP_REQUIRED: "이메일 인증을 마친 운영자가 필요해요.",
  GATE_INCOMPLETE: "출시 전 확인과 자동 점검을 다시 확인해 주세요.",
  CAPACITY: `회원 한도 ${DIRECT_CAPACITY}명에 도달했어요.`,
};
const unknown = "처리 결과를 확인할 수 없어요. 새로고침 후 운영 상태를 확인해 주세요.";

export async function directOpen(_previous: string, form: FormData): Promise<string> {
  if (getAppDataSource() !== "supabase" || !(form instanceof FormData) ||
      form.getAll("intent").length !== 1 || form.get("intent") !== "open-100") return "가입 열기를 다시 선택해 주세요.";
  if (!isLaunchReady(await loadLaunchReadiness())) return errors.GATE_INCOMPLETE;
  try {
    // The database verifies the operator's live session, readiness, current staff,
    // pause and capacity under the same lock used by invitation redemptions.
    const { data, error } = await (await createServerSupabaseClient())
      .rpc("direct_open",{ p_evidence: "운영자 네 항목 확인 및 자동 점검 통과" }).abortSignal(AbortSignal.timeout(8000));
    if (error) return Object.hasOwn(errors,error.message) ? errors[error.message] : unknown;
    if (data !== true) return unknown;
    revalidatePath("/ops");
    return "";
  } catch {
    return unknown;
  }
}
