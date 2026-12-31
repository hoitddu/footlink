"use client";

import Link from "next/link";
import { BellRing, CheckCheck, ChevronRight, CircleX, ShieldCheck, UserPlus } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { DemoNotification } from "@/lib/types";
import { cn, formatStartAt } from "@/lib/utils";

function getNotificationIcon(notification: DemoNotification) {
  switch (notification.kind) {
    case "host_request_received":
      return UserPlus;
    case "request_rejected":
      return CircleX;
    case "request_confirmed":
      return ShieldCheck;
    default:
      return BellRing;
  }
}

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
  return (
    <section className="surface-card rounded-[20px] px-4 py-2">
      <div className="flex min-h-12 items-center justify-between gap-2">
        <h2 className="text-base font-bold tracking-tight text-[#092e27]">{title}</h2>
        {unreadCount > 0 && onMarkAllRead ? (
          <Button
            className="min-h-11 px-2 text-sm"
            size="sm"
            type="button"
            variant="ghost"
            onClick={onMarkAllRead}
          >
            <CheckCheck className="mr-1 size-4" aria-hidden="true" />
            모두 읽음
          </Button>
        ) : null}
      </div>

      <ul>
        {notifications.map((notification) => {
          const Icon = getNotificationIcon(notification);
          const read = Boolean(notification.read_at);

          return (
            <li key={notification.id} className="border-t border-[#e4ebe8]">
              <Link
                href={notification.href}
                className="-mx-2 flex items-start gap-3 rounded-xl px-2 py-4 hover:bg-[#f5f7f6]"
                onClick={() => {
                  if (!read) void onMarkRead?.(notification.id);
                }}
              >
                <span
                  className={cn(
                    "grid size-10 shrink-0 place-items-center rounded-full",
                    read ? "bg-[#eff3f1] text-[#50635d]" : "bg-[#092e27] text-[#c5fb5c]",
                  )}
                >
                  <Icon className="size-5" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1 wrap-anywhere">
                  <p className="font-bold leading-6 text-[#092e27]">{notification.title}</p>
                  <p className="mt-1 text-sm leading-5 text-[#42574f]">{notification.body}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[#50635d]">
                    {read ? (
                      <span>읽음</span>
                    ) : (
                      <span className="rounded-full bg-[#e7f7cf] px-2 py-1 font-bold text-[#254621]">
                        새 알림
                      </span>
                    )}
                    <time dateTime={notification.created_at}>{formatStartAt(notification.created_at)}</time>
                  </div>
                </div>
                <ChevronRight className="size-4 shrink-0 self-center text-[#50635d]" aria-hidden="true" />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
