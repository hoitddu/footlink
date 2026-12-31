"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ClipboardList, House, Plus, UserRound } from "lucide-react";

import { warmActivitySnapshot } from "@/lib/activity-snapshot-client";
import { warmCurrentProfile } from "@/lib/current-profile-client";
import { cn } from "@/lib/utils";

const items = [
  { href: "/home", label: "경기 찾기", icon: House },
  { href: "/activity", label: "내 활동", icon: ClipboardList },
  { href: "/create", label: "용병 모집", icon: Plus },
  { href: "/profile", label: "프로필", icon: UserRound },
];

function BottomNavFrame() {
  const pathname = usePathname();
  const hideOnFocusedFlow = pathname.startsWith("/match/") || pathname.startsWith("/create");

  function prefetchLinkedState(href: string) {
    if (href === "/activity" || href === "/create" || href === "/profile") {
      void warmCurrentProfile();
    }

    if (href !== "/activity") {
      return;
    }

    void warmActivitySnapshot().catch(() => {
      // Best-effort prefetch only.
    });
  }

  if (hideOnFocusedFlow) {
    return null;
  }

  return (
    <div className="fixed inset-x-0 bottom-0 z-50 mx-auto max-w-[var(--app-width)] border-t border-[#dde6e1] bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md">
      <nav aria-label="주 메뉴" className="grid h-[var(--app-bottom-nav-visual-height)] grid-cols-4 items-stretch px-1">
        {items.map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href || (item.href === "/home" && pathname.startsWith("/match/"));

          return (
            <Link
              key={item.href}
              href={item.href}
              onMouseEnter={() => prefetchLinkedState(item.href)}
              onFocus={() => prefetchLinkedState(item.href)}
              onTouchStart={() => prefetchLinkedState(item.href)}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex flex-col items-center justify-center gap-1 text-[13px] leading-5 font-semibold tracking-tight transition hover:text-[#092e27]",
                active ? "font-extrabold text-[#092e27]" : "text-[#52655f]",
              )}
            >
              <span className={cn(
                "grid h-7 w-12 place-items-center rounded-full",
                active && "bg-[#c5fb5c]",
                item.href === "/create" && "bg-[#092e27] text-white",
              )}>
                <Icon size={21} strokeWidth={active ? 2.5 : 2} />
              </span>
              {item.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

export function BottomNav() {
  return <BottomNavFrame />;
}
