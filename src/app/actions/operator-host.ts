"use server";

import { revalidatePath } from "next/cache";
import { getEnrollmentAction } from "@/app/actions/account";
import { getAppDataSource } from "@/lib/app-config";
import { CONSENT_VERSION } from "@/lib/current-profile-beta";
import { type JoinFields, profileProblem } from "@/lib/group-entry";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { publicPolicy } from "@/lib/support-email";

const messages = {
  identity: "인증한 카카오 계정으로 다시 로그인해 주세요.",
  forbidden: "현재 계정은 모집자로 등록할 수 없어요. 운영자 권한과 이용 상태를 확인해 주세요.",
  capacity: "가입 회원과 초대 예약으로 정원이 가득 찼어요. 사용하지 않는 초대가 있는지 확인해 주세요.",
  consent: "필수 동의를 다시 확인해 주세요.",
};
const failed = "등록 결과를 확인하지 못했어요. 운영자 도구에서 상태를 다시 확인해 주세요.";

export async function registerOperatorHost(owner: string, fields: JoinFields): Promise<string> {
  if (getAppDataSource() !== "supabase" || !publicPolicy(process.env)) return "공개 안내를 게시한 뒤 등록할 수 있어요.";
  if (!fields || fields.adult !== true || fields.consent !== true || fields.sharing !== true ||
      fields.version !== CONSENT_VERSION) return messages.consent;
  if (typeof fields.nickname !== "string" || profileProblem(fields)) return "닉네임, 연령대와 실력을 확인해 주세요.";
  try {
    const status = await getEnrollmentAction();
    if (!owner || owner !== status.ownerId || !status.operator || status.suspended) return messages.forbidden;
    const { data, error } = await (await createServerSupabaseClient()).rpc("operator_host_signup", {
      p_adult: true, p_consent_version: CONSENT_VERSION, p_consent: true, p_sharing: true,
      p_nickname: fields.nickname.trim(), p_age: fields.age, p_skill: fields.skill,
    }).abortSignal(AbortSignal.timeout(8000));
    if (error) return error.message === "INVALID_PROFILE" ? "프로필에 연락처나 링크를 넣지 마세요." : failed;
    if (data?.status !== "joined" && data?.status !== "member") {
      return Object.hasOwn(messages, data?.status) ? messages[data.status as keyof typeof messages] : failed;
    }
    revalidatePath("/ops");
    return "joined";
  } catch { return failed; }
}
