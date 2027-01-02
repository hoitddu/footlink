import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getActionAccess } from "@/app/actions/open-signup";
import { ActionStep, MemberReturn } from "@/components/profile/open-signup";
import { Wordmark } from "@/components/app/wordmark";
import { Button } from "@/components/ui/button";
import { isDemoDataSource } from "@/lib/app-config";
import { signupFailures, signupReturn } from "@/lib/open-signup";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "경기 신청과 모집 | 풋링크", referrer: "same-origin", robots: { index: false, follow: false },
};

async function ContinueAction({ path }: { path: string }) {
  const access = await getActionAccess(path).catch(() => null);
  if (!access) return <p role="alert">{signupFailures.unavailable}</p>;
  const { status, signup } = access;
  if (status.suspended) return <p>현재 이용이 제한된 계정이에요. 내 계정에서 상태를 확인해 주세요.</p>;
  if (status.renew || status.recovery) return <p>기존 계정의 인증 또는 동의 갱신을 먼저 마쳐 주세요. <Link href="/profile" className="font-bold underline">프로필 확인</Link></p>;
  if (status.enrolled) return <MemberReturn path={path} />;
  if (status.operator) return <Button asChild className="w-full"><Link href="/ops/host">모집자 프로필 등록</Link></Button>;
  if (signup !== "open") return <>
    <p role="status">{signupFailures[signup]}</p>
    {!status.ownerId && <Button asChild className="w-full">
      <Link href={"/account?returnTo=" + encodeURIComponent(path)} prefetch={false}>기존 회원 로그인</Link>
    </Button>}
  </>;
  return <ActionStep access={access} path={path} />;
}

// This is the OAuth return screen for two actions, never a standalone signup destination.
export default async function Signup({ searchParams }: { searchParams: Promise<{ returnTo?: string | string[] }> }) {
  const path = signupReturn((await searchParams).returnTo);
  if (!path || isDemoDataSource()) redirect("/home");
  const match = path.startsWith("/match/");
  return <main className="min-h-dvh bg-[#f0f4fa] px-3 pb-10 pt-3 text-[#101828] sm:pt-12">
    <div className="mx-auto max-w-[456px]">
      <article className="overflow-hidden rounded-[26px] bg-white shadow-lg">
        <header className="flex items-center justify-between border-b border-border bg-white px-5 py-5 sm:px-7">
          <Link href="/home" aria-label="경기 찾기"><Wordmark /></Link>
          <h1 className="font-bold">{match ? "경기 신청" : "용병 모집"}</h1>
        </header>
        <section className="space-y-4 break-keep px-5 py-6 text-sm leading-6 sm:px-7">
          <ContinueAction path={path} />
        </section>
      </article>
      <footer className="mt-3 flex justify-center gap-6 text-sm font-semibold text-[#455470]">
        <Link className="py-3" href={match ? path : "/home"} prefetch={false}>{match ? "경기로 돌아가기" : "경기 둘러보기"}</Link>
        <Link className="py-3" href="/account" prefetch={false}>내 계정</Link>
      </footer>
    </div>
  </main>;
}
