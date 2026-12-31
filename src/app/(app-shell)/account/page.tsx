import Link from "next/link";
import { ChevronRight } from "lucide-react";

import { getEnrollmentAction } from "@/app/actions/account";
import { BackButton } from "@/components/app/back-button";
import { AccountPanel } from "@/components/profile/account-panel";
import { isDemoDataSource } from "@/lib/app-config";
import { getServerAuthUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function AccountPage() {
  const demo = isDemoDataSource();
  const user = demo ? null : await getServerAuthUser();
  const status = user ? await getEnrollmentAction().catch(() => null) : null;
  const email = user?.email && user.email_confirmed_at && !user.is_anonymous ? user.email : null;
  const links = [
    { href: "/privacy", title: "이용 규칙과 개인정보 처리 안내" },
    { href: "/safety", title: "신고 및 요청 내역" },
    { href: "/attendance", title: "모집 경기 출석 관리" },
    ...(status?.operator ? [{ href: "/ops", title: "운영자 도구" }] : []),
  ];

  return (
    <>
      <header className="flex min-h-14 items-center gap-3">
        <BackButton href="/profile" ariaLabel="프로필로 돌아가기" />
        <h1 className="text-[21px] font-extrabold tracking-tight">계정 관리</h1>
      </header>
      {demo ? (
        <p className="surface-card rounded-2xl p-4 text-sm leading-6">미리보기에서는 이메일 연결과 개인정보 요청을 사용할 수 없어요. 실제 개인정보는 입력하지 마세요.</p>
      ) : (
        <AccountPanel key={user?.id ?? "guest"} owner={user?.id ?? null} email={email} />
      )}
      <nav aria-label="계정 안내" className="surface-card divide-y divide-[#e3ebe7] rounded-[20px] px-4">
        {links.map(({ href, title }) => (
          <Link key={href} href={href} className="flex min-h-14 items-center justify-between gap-2 font-semibold">
            {title}<ChevronRight aria-hidden size={18} />
          </Link>
        ))}
      </nav>
    </>
  );
}
