"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell } from "lucide-react";
import { BackButton } from "@/components/app/back-button";

const pageTitles: Record<string, string> = {
  "/activity": "내 활동",
  "/profile": "내 프로필",
  "/create": "용병 모집",
  "/notifications": "알림",
  "/attendance": "출석과 환불 기록",
  "/account": "계정 관리",
  "/privacy": "이용 규칙과 개인정보 처리 안내",
  "/safety": "신고·차단",
  "/ops": "서비스 운영",
};

export function ScreenHeader({ href = "/home", ariaLabel = "경기 목록으로 돌아가기" }: {href?: string; ariaLabel?: string}) {
  const pathname = usePathname();
  const showBell = !["/notifications", "/create", "/privacy"].includes(pathname);
  return (
    <header className="fl-header">
      <BackButton href={href} ariaLabel={ariaLabel} />
      <h1>{pageTitles[pathname] ?? "경기 상세"}</h1>
      {showBell ? (
        <Link href="/notifications" aria-label="알림 보기" className="fl-bell"><Bell size={21}/></Link>
      ) : <span aria-hidden />}
    </header>
  );
}
