"use client";

import Link from "next/link";
import { AlarmClock, Bell, CalendarMinus, CheckCheck, ChevronRight, CircleX, MessageCircle, ShieldCheck, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { kstDateId } from "@/lib/kst";
import type { DemoNotification } from "@/lib/types";
import { cn, formatTimeOnly } from "@/lib/utils";

function activityHref(notification: DemoNotification) {
  const forHost = ["host_request_received", "contact_reminder", "cancellation_requested"].includes(notification.kind);
  const params = new URLSearchParams({ tab: forHost ? "listings" : "requests" });
  const target = forHost ? notification.related_match_id : notification.related_request_id;
  if (target) params.set("highlight", target);
  return `/activity?${params}`;
}

const icons = {
  host_request_received: UserPlus,
  request_accepted: MessageCircle,
  request_confirmed: ShieldCheck,
  cancellation_requested: CalendarMinus,
  cancellation_approved: CheckCheck,
  contact_reminder: AlarmClock,
  request_expired: AlarmClock,
  request_rejected: CircleX,
};
const date = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", month: "long", day: "numeric", weekday: "long",
});

export function NotificationCenter({
  notifications,
  unreadCount,
  onMarkAllRead,
  onMarkRead,
  title,
}: {
  notifications: DemoNotification[];
  unreadCount: number;
  onMarkAllRead?: () => void | Promise<void>;
  onMarkRead?: (notificationId: string) => void | Promise<void>;
  title: string;
}) {
  const groups = new Map<string, DemoNotification[]>();
  for (const notification of notifications) {
    const timestamp = Date.parse(notification.created_at);
    const id = Number.isFinite(timestamp) ? kstDateId(timestamp) : "";
    const entries = groups.get(id);
    if (entries) entries.push(notification);
    else groups.set(id, [notification]);
  }

  return (
    <section className="space-y-3">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-3">
        <h2 className="text-[18px] font-extrabold tracking-tight text-[#101828]">{title}</h2>
        {unreadCount > 0 && onMarkAllRead && (
          <Button className="min-h-11 gap-1.5 px-1 text-[14px] text-[#2145c7]" size="sm"
            type="button" variant="ghost" onClick={onMarkAllRead}>
            <CheckCheck className="size-[17px]" aria-hidden="true" />
            모두 읽음
          </Button>
        )}
      </div>
      {[...groups].map(([id, entries]) => (
        <div key={id} className="grid min-w-0 items-start gap-2 min-[960px]:grid-cols-[176px_1fr]">
          <h3 className="text-[13px] font-bold tabular-nums text-[#556277] min-[960px]:pt-5">
            {id ? <time dateTime={id}>{date.format(new Date(entries[0].created_at))}</time> : "이전 알림"}
          </h3>
          <ul className="surface-card min-w-0 divide-y divide-[#e4e9f2] rounded-[18px]">
            {entries.map((notification) => {
              const Icon = Object.hasOwn(icons, notification.kind) ? icons[notification.kind] : Bell;
              const read = Boolean(notification.read_at);
              return (
                <li key={notification.id}>
                  <Link href={activityHref(notification)}
                    className="group flex items-start gap-3 rounded-[18px] p-4 transition hover:bg-[#f8faff] sm:p-5"
                    onClick={() => { if (!read) void onMarkRead?.(notification.id); }}>
                    <span aria-hidden="true" className={cn(
                      "grid size-[40px] shrink-0 place-items-center rounded-[13px]",
                      read ? "bg-[#edf1f7] text-[#556277]" :
                        notification.kind === "request_confirmed" ? "bg-[#c4fa35] text-[#101828]" : "bg-[#e9eeff] text-[#244ff1]",
                    )}>
                      <Icon size={20} />
                    </span>
                    <div className="min-w-0 flex-1 wrap-anywhere">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] font-medium text-[#556277]">
                        {read ? <span>읽음</span> : (
                          <span className="inline-flex items-center gap-1 font-bold text-[#244ff1]">
                            <span className="size-[6px] rounded-full bg-current" />새 알림
                          </span>
                        )}
                        {id && <time dateTime={notification.created_at} className="tabular-nums">{formatTimeOnly(notification.created_at)}</time>}
                      </div>
                      <p className={cn("mt-1 text-[16px] leading-6 tracking-tight", read ? "font-semibold text-[#45536a]" : "font-extrabold text-[#101828]")}>
                        {notification.kind === "request_accepted" ? "모집자가 연락처를 공유했어요" : notification.title}
                      </p>
                      <p className="mt-1 text-[14px] leading-[1.55] text-[#556277]">
                        {notification.body}
                        {notification.kind === "request_accepted" && " 참가 확정 여부는 내 활동에서 확인하세요."}
                      </p>
                    </div>
                    <ChevronRight className="size-[17px] shrink-0 self-center text-[#66758d] group-hover:text-[#244ff1]" aria-hidden="true" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}
