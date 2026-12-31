import Link from "next/link";
import { ChevronRight, ClipboardCheck, Flag, KeyRound, PanelsTopLeft, ShieldCheck } from "lucide-react";

export function SettingsLinks({ account = false, operator = false }: { account?: boolean; operator?: boolean }) {
  const rows = [
    ...(!account ? [{ icon: KeyRound, href: "/account", title: "계정 관리 및 이메일 로그인" }] : []),
    { icon: ShieldCheck, href: "/privacy", title: account ? "이용 규칙과 개인정보 처리 안내" : "개인정보 처리 안내" },
    { icon: Flag, href: "/safety", title: "신고 및 요청 내역" },
    ...(account ? [{ icon: ClipboardCheck, href: "/attendance", title: "모집 경기 출석 관리" }] : []),
    ...(operator ? [{ icon: PanelsTopLeft, href: "/ops", title: "운영자 도구" }] : []),
  ];
  return (
    <nav aria-label="계정 안내" className="surface-card divide-y divide-[#e9edf5] px-4 sm:px-5">
      {rows.map(({ icon: Icon, href, title }) => (
        <Link key={href} href={href} prefetch={false}
          className="group flex min-h-14 items-center gap-3 py-3 text-[15px] font-semibold text-[#101828] transition-colors hover:text-[#244ff1]">
          <Icon aria-hidden size={19} className="shrink-0 text-[#556277] group-hover:text-[#244ff1]" />
          <span className="min-w-0 wrap-anywhere">{title}</span>
          <ChevronRight aria-hidden size={17} className="ml-auto shrink-0 text-[#768197]" />
        </Link>
      ))}
    </nav>
  );
}
