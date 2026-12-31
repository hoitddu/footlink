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
};

export function ScreenHeader({
  href = "/home",
  ariaLabel = "경기 목록으로 돌아가기",
}: {
  href?: string;
  ariaLabel?: string;
}) {
  const pathname = usePathname();
  return (
    <header className="flex min-h-14 items-center justify-between gap-2">
      <BackButton href={href} ariaLabel={ariaLabel} />
      <h1 className="text-[21px] font-extrabold tracking-tight text-[#092e27]">{pageTitles[pathname] ?? "경기 상세"}</h1>
      {pathname === "/notifications" || pathname === "/create" ? (
        <span aria-hidden="true" className="w-11" />
      ) : (
        <Link href="/notifications" aria-label="알림 보기" className="grid size-11 place-items-center rounded-full text-[#092e27] hover:bg-black/5">
          <Bell size={21} />
        </Link>
      )}
    </header>
  );
}
