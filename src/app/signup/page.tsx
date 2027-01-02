import type { Metadata } from "next";
import Link from "next/link";
import { getEnrollmentAction } from "@/app/actions/account";
import { getSignupWindowAction } from "@/app/actions/open-signup";
import { MemberReturn, OpenSignup } from "@/components/profile/open-signup";
import { SocialLogin } from "@/components/profile/social-login";
import { Button } from "@/components/ui/button";
import { isDemoDataSource } from "@/lib/app-config";
import { signupFailures, signupPath, signupReturn } from "@/lib/open-signup";
import { socialProviders } from "@/lib/social-config";
import { getServerAuthUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "회원가입 | 풋링크", referrer: "same-origin", robots: { index: false, follow: false },
};

async function SignupStep({ path }: { path: string }) {
  const providers = socialProviders();
  if (isDemoDataSource()) return <p>예시 화면에서는 회원가입을 할 수 없어요.</p>;
  const [status, availability] = await Promise.all([
    getEnrollmentAction().catch(() => null), getSignupWindowAction(),
  ]);
  if (!status) return <p role="alert">{signupFailures.unavailable}</p>;
  if (status.suspended) return <p>현재 이용이 제한된 계정이에요. 내 계정에서 상태를 확인해 주세요.</p>;
  if (status.renew || status.recovery) return <p>기존 계정의 인증 또는 동의 갱신을 먼저 마쳐 주세요. <Link href="/profile" className="font-bold underline">프로필 확인</Link></p>;
  if (status.enrolled) return <MemberReturn path={path} />;
  if (status.operator) return <Button asChild className="w-full"><Link href="/ops/host">모집자 프로필 등록</Link></Button>;
  if (availability !== "open") return <>
    <p role="status">{signupFailures[availability]}</p>
    {!status.ownerId && <Button asChild className="w-full">
      <Link href={"/account?returnTo=" + encodeURIComponent(path)} prefetch={false}>기존 회원 로그인</Link>
    </Button>}
  </>;
  if (!status.ownerId) return <>
    <p>만 19세 이상이면 초대 코드 없이 가입할 수 있어요. 이미 회원이라면 같은 계정으로 로그인하세요.</p>
    <SocialLogin providers={providers} returnTo={signupPath(path)} />
  </>;
  const user = await getServerAuthUser();
  if (user?.is_anonymous) return <p role="alert">
    이 기기에 익명 계정이 남아 있어요. 기존 기록이 필요하면 내 계정에서 이메일을 먼저 연결하세요. 새로 가입하려면 다른 브라우저에서 이 페이지를 열어 주세요.
  </p>;
  if (!user || !user.email || !user.email_confirmed_at ||
    !user.identities?.some(identity => providers.some(provider => provider === identity.provider))) {
    return <p role="alert">{signupFailures.identity}</p>;
  }
  return <OpenSignup owner={status.ownerId} path={path} />;
}

export default async function Signup({ searchParams }: { searchParams: Promise<{ returnTo?: string | string[] }> }) {
  const path = signupReturn((await searchParams).returnTo);
  const match = path.startsWith("/match/");
  return <main className="min-h-dvh bg-[#f0f4fa] px-3 pb-10 pt-3 text-[#101828] sm:pt-12">
    <div className="mx-auto max-w-[456px]">
      <article className="overflow-hidden rounded-[26px] bg-white shadow-lg">
        <header className="bg-[#0b1932] px-5 py-6 text-white sm:px-7">
          <Link href="/" className="font-black italic tracking-tight text-[#c4fa35]">FOOTLINK</Link>
          <h1 className="mt-5 text-2xl font-extrabold">풋링크 회원가입</h1>
          <p className="mt-2 break-keep text-sm">{match ? "가입 후 이 경기로 돌아와 참여 내용을 확인하고 직접 신청해 주세요." : "한 계정으로 경기 신청과 모집을 모두 할 수 있어요."}</p>
        </header>
        <section className="space-y-4 break-keep px-5 py-6 text-sm leading-6 sm:px-7">
          <SignupStep path={path} />
        </section>
      </article>
      <footer className="mt-3 flex justify-center gap-6 text-sm font-semibold text-[#455470]">
        <Link className="py-3" href={match ? path : "/home"} prefetch={false}>{match ? "경기로 돌아가기" : "경기 둘러보기"}</Link>
        <Link className="py-3" href="/account" prefetch={false}>내 계정</Link>
      </footer>
    </div>
  </main>;
}
