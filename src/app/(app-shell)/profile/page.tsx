import Link from "next/link";
import { ChevronRight, KeyRound } from "lucide-react";

import { ScreenHeader } from "@/components/app/screen-header";
import { EnrollmentGate } from "@/components/profile/enrollment-gate";
import { getAppDataSource } from "@/lib/app-config";
import { ProfileForm } from "@/components/profile/profile-form";

type ProfilePageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function ProfilePage({ searchParams }: ProfilePageProps) {
  const resolved = await searchParams;
  const requestedReturn = Array.isArray(resolved.returnTo) ? resolved.returnTo[0] : resolved.returnTo;
  const returnTo = requestedReturn && /^\/(home|activity|create|match\/[a-zA-Z0-9_-]+|notifications)(?:\?|$)/.test(requestedReturn)
    ? requestedReturn : undefined;
  const flash = Array.isArray(resolved.flash) ? resolved.flash[0] : resolved.flash;
  const dataSource = getAppDataSource();

  return (
    <>
      <ScreenHeader href={returnTo ?? "/home"} ariaLabel={returnTo ? "이전 화면으로 돌아가기" : "홈으로 돌아가기"} />
      <section className="surface-card rounded-[20px] px-4">
        <Link href="/account" prefetch={false} className="flex min-h-14 items-center gap-2 font-bold">
          <KeyRound aria-hidden size={18} />
          계정 관리 및 이메일 로그인
          <ChevronRight aria-hidden className="ml-auto" size={18} />
        </Link>
        <div className="flex items-center justify-between gap-2 border-t border-[#e3ebe7] text-sm font-semibold text-[#50635d]">
          <Link className="py-3" href="/privacy">개인정보 처리 안내</Link>
          <Link className="py-3" href="/safety">신고 및 요청 내역</Link>
        </div>
      </section>
      <EnrollmentGate>
        <ProfileForm
          dataSource={dataSource}
          returnTo={returnTo}
          flash={flash === "saved" ? "saved" : undefined}
        />
      </EnrollmentGate>
    </>
  );
}
