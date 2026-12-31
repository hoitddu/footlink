"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, CalendarCheck2, MapPin, Plus, Search, UserRound } from "lucide-react";
import { Wordmark } from "@/components/app/wordmark";
import { warmActivitySnapshot } from "@/lib/activity-snapshot-client";
import { warmCurrentProfile } from "@/lib/current-profile-client";
import styles from "./navigation.module.css";

const items = [
  { href: "/home", label: "경기 찾기", icon: Search },
  { href: "/activity", label: "내 활동", icon: CalendarCheck2 },
  { href: "/create", label: "용병 모집", icon: Plus },
  { href: "/profile", label: "프로필", icon: UserRound },
];

function warm(href: string) {
  if (href !== "/home") void warmCurrentProfile();
  if (href === "/activity") void warmActivitySnapshot().catch(() => {});
}

export function BottomNav() {
  const pathname = usePathname();
  const isMatch = pathname.startsWith("/match/");
  const focused = isMatch || pathname === "/create";
  const current = isMatch ? "/home" : ["/privacy", "/safety", "/account", "/ops"].includes(pathname) ? "/profile"
    : pathname === "/attendance" ? "/activity" : pathname;
  return (
    <div className={styles.frame} data-focused={focused}>
      <nav aria-label="주 메뉴" className={styles.nav}>
        <Link className={styles.brand} href="/" aria-label="풋링크 첫 화면"><Wordmark inverse /></Link>
        {items.map(({ href, label, icon: Icon }) => (
          <Link key={href} href={href}
            onMouseEnter={() => warm(href)} onFocus={() => warm(href)} onTouchStart={() => warm(href)}
            aria-current={current === href ? (pathname === href ? "page" : "location") : undefined}
            className={href === "/create" ? styles.post : styles.item}>
            <span><Icon size={22} strokeWidth={current === href ? 2.55 : 2} /></span>{label}
          </Link>
        ))}
        <span className={styles.city}><MapPin size={17} />수원</span>
        <Link href="/notifications" className={styles.bell} aria-label="알림 보기"
          aria-current={pathname === "/notifications" ? "page" : undefined}><Bell size={21} /></Link>
      </nav>
    </div>
  );
}
