import type { User } from "@supabase/supabase-js";

import { createBrowserSupabaseClient, getBrowserAuthUser } from "@/lib/supabase/browser";

type AuthClient = Pick<ReturnType<typeof createBrowserSupabaseClient>["auth"],
  "updateUser" | "signInWithOtp" | "verifyOtp">;
type Identity = Pick<User, "id" | "email" | "email_confirmed_at" | "is_anonymous" | "new_email">;

export function linkedEmail(user: Identity | null) {
  return !user?.is_anonymous && user?.email_confirmed_at && user.email ? user.email : null;
}

export const RESEND_SECONDS = 60;

export function resendSeconds(deadline: number, now = Date.now()) {
  const seconds = Math.ceil((deadline - now) / 1000);
  return seconds > 0 && seconds <= RESEND_SECONDS ? seconds : 0;
}

export function validEmail(address: string) {
  const email = address.trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

export class EmailBackoffError extends Error {}

// Do not expose provider messages, mailbox existence or project details.
function emailError({ code, status }: { code?: string; status?: number }, verifying: boolean, linking: boolean) {
  if (status === 429 || code === "over_email_send_rate_limit" || code === "over_request_rate_limit") {
    return new EmailBackoffError("인증 요청 한도에 도달했어요. 이미 받은 번호가 있으면 사용해 보세요. 제한이 계속되면 잠시 후 다시 시도하거나 운영자에게 문의해 주세요.");
  }
  if (code === "email_address_invalid") return new Error("메일을 받을 수 있는 이메일 주소를 입력해 주세요.");
  if (["email_address_not_authorized", "email_provider_disabled", "otp_disabled", "manual_linking_disabled"].includes(code ?? "")) {
    return new Error("지금은 인증 메일을 보낼 수 없어요. 새 초대 코드를 쓰지 말고 운영자에게 메일 발송 설정 확인을 요청해 주세요.");
  }
  if (status === 0 || (status ?? 0) >= 500 || code === "request_timeout") {
    if (verifying) return new Error("인증 결과를 확인할 수 없어요. 로그아웃하지 말고 네트워크 연결 후 계정 화면을 새로고침해 주세요.");
    return new EmailBackoffError("메일 발송 여부를 확인하지 못했어요. 받은편지함과 스팸함을 확인하고 계속 오지 않으면 운영자에게 문의해 주세요.");
  }
  if (verifying) return new Error("인증번호가 맞지 않거나 만료됐어요. 가장 최근 메일의 번호를 확인하거나 다시 받아 주세요.");
  return new Error(linking
    ? "주소를 확인해 주세요. 다른 계정에 연결한 주소라면 이 화면을 유지하고 다른 브라우저에서 기존 계정으로 로그인하세요."
    : "이전에 연결한 주소를 확인해 주세요. 인증 메일을 받지 못하면 운영자에게 문의해 주세요.");
}

// Linking never signs in to a different account. Recovery is only available when signed out.
export async function changeEmailSession(
  owner: string | null,
  address: string,
  token?: string,
  auth: AuthClient = createBrowserSupabaseClient().auth,
  readUser: () => Promise<Identity | null> = getBrowserAuthUser,
) {
  const email = address.trim().toLowerCase();
  if (!validEmail(email)) {
    throw new Error("이메일 주소를 확인해 주세요.");
  }

  const current = await readUser().catch(() => {
    throw new Error("로그인 상태를 확인할 수 없어요. 로그아웃하지 말고 연결 상태를 확인한 뒤 다시 시도해 주세요.");
  });
  if ((current?.id ?? null) !== owner || (current && !current.is_anonymous)) {
    throw new Error("로그인 상태가 바뀌었어요. 화면을 새로고침해 주세요.");
  }

  if (token === undefined) {
    const { error } = owner
      ? await auth.updateUser({ email })
      : await auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
    if (error) throw emailError(error, false, !!owner);
    return;
  }

  if (!/^\d{6,10}$/.test(token.trim())) throw new Error("메일의 숫자 인증번호를 입력해 주세요.");
  if (owner && current?.new_email?.toLowerCase() !== email) {
    throw new Error("이 계정에서 요청한 주소와 달라요. 같은 브라우저에서 인증번호를 요청한 주소를 확인해 주세요.");
  }
  const { data, error } = await auth.verifyOtp({ email, token: token.trim(), type: owner ? "email_change" : "email" });
  if (error) throw emailError(error, true, !!owner);
  const verified = await readUser().catch(() => null);
  if (!verified || (owner && verified.id !== owner) || (data.user && verified.id !== data.user.id) ||
      linkedEmail(verified)?.toLowerCase() !== email) {
    throw new Error("연결을 확인하지 못했어요. 로그아웃하지 말고 계정 화면을 새로고침해 주세요.");
  }
}

export async function signOutLocally(owner: string) {
  if ((await getBrowserAuthUser())?.id !== owner) {
    throw new Error("로그인 상태가 바뀌었어요. 화면을 새로고침해 주세요.");
  }
  const { error } = await createBrowserSupabaseClient().auth.signOut({ scope: "local" });
  if (error) throw new Error("로그아웃하지 못했어요. 연결 상태를 확인하고 다시 시도해 주세요.");
}
