import { AGE_BANDS } from "@/lib/constants";
import { validateProfile } from "@/lib/listing-validation";
import type { SkillLevel } from "@/lib/types";

export type JoinFields = {
  nickname: string; age: number; skill: SkillLevel | null;
  adult: boolean; consent: boolean; sharing: boolean; version: string;
};

export function validGroupToken(token: unknown): token is string {
  return typeof token === "string" && /^[0-9a-f]{64}$/.test(token);
}

export function profileProblem(fields: JoinFields) {
  if (!fields || !fields.skill || !AGE_BANDS.some(band => fields.age === band.value))
    return "연령대와 실력을 선택해 주세요.";
  return validateProfile({
    nickname: fields.nickname, age: fields.age, skill_level: fields.skill,
    preferred_mode: "solo", preferred_regions: ["수원"],
  });
}

export const inviteFailures = {
  invalid: "단톡방에서 받은 초대 링크를 끝까지 복사해 다시 열어 주세요.",
  expired: "초대 기간이 끝났어요. 초대한 분에게 새 링크를 요청해 주세요.",
  full: "이번 초대 인원이 다 찼어요. 이미 가입했다면 내 계정에서 로그인할 수 있어요.",
  revoked: "사용이 중지된 초대예요. 초대한 분에게 새 링크를 요청해 주세요.",
  closed: "지금은 이 링크로 신규 가입을 받지 않아요. 기존 회원은 계속 이용할 수 있어요.",
  session: "로그인한 계정이 바뀌었어요. 이 브라우저에서 다시 확인해 주세요.",
  identity: "인증된 이메일이 있는 간편 로그인 계정이 필요해요. 기존 계정이 있다면 내 계정에서 확인해 주세요.",
  forbidden: "현재 계정으로는 초대를 사용할 수 없어요. 내 계정에서 상태를 확인해 주세요.",
  consent: "이용 안내와 필수 동의 항목을 다시 확인해 주세요.",
  limited: "짧은 시간에 요청이 많았어요. 잠시 후 다시 시도해 주세요.",
  unavailable: "가입 상태를 확인하지 못했어요. 같은 브라우저에서 다시 확인해 주세요.",
  storage: "이 브라우저에서 로그인 정보를 유지하기 어려워요. 원래 초대 링크를 Safari나 Chrome에서 열어 주세요.",
} as const;

export type InviteFailure = keyof typeof inviteFailures;
export type InviteCheck =
  | { state: "login" }
  | { state: "signup"; owner: string; game: boolean }
  | { state: "member"; href: string }
  | { state: "error"; reason: InviteFailure };
