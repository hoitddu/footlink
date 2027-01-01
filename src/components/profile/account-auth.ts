import type { User } from "@supabase/supabase-js";

import { createBrowserSupabaseClient, getBrowserAuthUser } from "@/lib/supabase/browser";

type AuthClient = Pick<ReturnType<typeof createBrowserSupabaseClient>["auth"],
  "updateUser" | "signInWithOtp" | "verifyOtp">;
type Identity = Pick<User, "id" | "email" | "email_confirmed_at" | "is_anonymous" | "new_email">;

export function linkedEmail(user: Identity | null) {
  return !user?.is_anonymous && user?.email_confirmed_at && user.email ? user.email : null;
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
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new Error("이메일 주소를 확인해 주세요.");
  }

  const current = await readUser();
  if ((current?.id ?? null) !== owner || (current && !current.is_anonymous)) {
    throw new Error("로그인 상태가 바뀌었어요. 화면을 새로고침해 주세요.");
  }

  if (token === undefined) {
    const { error } = owner
      ? await auth.updateUser({ email })
      : await auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
    if (error) throw new Error("인증번호를 요청하지 못했어요. 주소를 확인한 뒤 잠시 후 다시 시도해 주세요.");
    return;
  }

  if (!/^\d{6,10}$/.test(token.trim())) throw new Error("메일의 숫자 인증번호를 입력해 주세요.");
  if (current?.new_email && current.new_email.toLowerCase() !== email) {
    throw new Error("연결할 이메일이 바뀌었어요. 주소를 다시 확인해 주세요.");
  }
  const { data, error } = await auth.verifyOtp({ email, token: token.trim(), type: owner ? "email_change" : "email" });
  if (error) throw new Error("인증번호가 맞지 않거나 만료됐어요. 새 번호를 요청해 주세요.");
  const verified = await readUser();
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
