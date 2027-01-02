"use client";

import { Bell, CheckCheck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useVisibleRefresh } from "@/components/app/use-visible-refresh";
import { useMemo, useRef, useState } from "react";

import { markNotificationsReadAction } from "@/app/actions/requests";
import { NotificationCenter } from "@/components/activity/notification-center";
import { ActivityFilterButton, EmptyActivity } from "@/components/activity/activity-controls";
import { ScreenHeader } from "@/components/app/screen-header";
import { Button } from "@/components/ui/button";
import { useDemoApp } from "@/lib/demo-state/provider";
import { getNotificationsForCurrentProfile } from "@/lib/demo-state/selectors";
import type { DemoAppState } from "@/lib/types";

type InboxFilter = "unread" | "all";

function NotificationsScreenBody({
  state,
  notificationsReadEnabled,
  onMarkNotificationsRead,
}: {
  state: DemoAppState;
  notificationsReadEnabled: boolean;
  onMarkNotificationsRead?: (notificationIds: string[]) => void | Promise<void>;
}) {
  const notifications = useMemo(() => getNotificationsForCurrentProfile(state), [state]);
  const [readError, setReadError] = useState(false);
  const pendingReads = useRef(new Set<string>());
  const [optimisticReadIds, setOptimisticReadIds] = useState<string[]>([]);
  const [filter, setFilter] = useState<InboxFilter>(() =>
    notifications.some((notification) => !notification.read_at) ? "unread" : "all",
  );

  const localReadIds = useMemo(
    () =>
      new Set([
        ...notifications
          .filter((notification) => notification.read_at)
          .map((notification) => notification.id),
        ...optimisticReadIds,
      ]),
    [notifications, optimisticReadIds],
  );

  const resolvedNotifications = useMemo(
    () =>
      notifications.map((notification) => ({
        ...notification,
        read_at: localReadIds.has(notification.id)
          ? notification.read_at ?? new Date().toISOString()
          : notification.read_at,
      })),
    [localReadIds, notifications],
  );

  const unreadNotificationIds = useMemo(
    () =>
      resolvedNotifications
        .filter((notification) => !notification.read_at)
        .map((notification) => notification.id),
    [resolvedNotifications],
  );

  const filteredNotifications = useMemo(
    () =>
      filter === "unread"
        ? resolvedNotifications.filter((notification) => !notification.read_at)
        : resolvedNotifications,
    [filter, resolvedNotifications],
  );

  async function handleMarkRead(notificationIds: string[]) {
    const ids = notificationIds.filter((id) => !localReadIds.has(id) && !pendingReads.current.has(id));
    if (!ids.length) return;
    ids.forEach((id) => pendingReads.current.add(id));
    setReadError(false);
    setOptimisticReadIds((current) => Array.from(new Set([...current, ...ids])));
    try {
      await onMarkNotificationsRead?.(ids);
    } catch {
      const failed = new Set(ids);
      setOptimisticReadIds((current) => current.filter((id) => !failed.has(id)));
      setReadError(true);
    } finally {
      ids.forEach((id) => pendingReads.current.delete(id));
    }
  }

  const caughtUp = filter === "unread" && notifications.length > 0;

  return (
    <div className="space-y-4">
      <ScreenHeader />
      <div role="group" aria-label="알림 필터" className="grid grid-cols-2 gap-1 rounded-2xl border border-border bg-white p-1 min-[960px]:w-[440px]">
        <ActivityFilterButton
          active={filter === "unread"}
          count={unreadNotificationIds.length}
          label="미확인"
          onClick={() => setFilter("unread")}
        />
        <ActivityFilterButton
          active={filter === "all"}
          count={resolvedNotifications.length}
          label="전체"
          onClick={() => setFilter("all")}
        />
      </div>

      {readError ? (
        <p role="alert" className="rounded-[14px] bg-[#fff0ef] px-4 py-3 text-sm text-[#a32d26]">
          읽음 상태를 저장하지 못했어요. 다시 시도해 주세요.
        </p>
      ) : null}

      {filteredNotifications.length > 0 ? (
        <NotificationCenter
          notifications={filteredNotifications}
          unreadCount={unreadNotificationIds.length}
          title={filter === "unread" ? "미확인 알림" : "전체 알림"}
          onMarkAllRead={
            notificationsReadEnabled ? () => handleMarkRead(unreadNotificationIds) : undefined
          }
          onMarkRead={
            notificationsReadEnabled ? (id) => handleMarkRead([id]) : undefined
          }
        />
      ) : caughtUp ? (
        <EmptyActivity
          icon={CheckCheck}
          title="새 알림을 모두 확인했어요"
          hint="지난 알림은 전체 탭에서 볼 수 있어요."
        >
          <Button type="button" onClick={() => setFilter("all")}>전체 알림 보기</Button>
        </EmptyActivity>
      ) : (
        <EmptyActivity
          icon={Bell}
          title="아직 알림이 없어요"
          hint="신청 결과와 새 모집 요청을 여기서 확인할 수 있어요."
        >
          <Button asChild><Link href="/home">경기 찾기</Link></Button>
        </EmptyActivity>
      )}
    </div>
  );
}

function DemoNotificationsScreen() {
  const { state, actions } = useDemoApp();

  return (
    <NotificationsScreenBody
      state={state}
      notificationsReadEnabled
      onMarkNotificationsRead={(notificationIds) => {
        if (notificationIds.length > 0) {
          actions.markNotificationsRead(notificationIds);
        }
      }}
    />
  );
}

export function NotificationsScreen({ stateSnapshot }: { stateSnapshot?: DemoAppState }) {
  const router = useRouter();
  useVisibleRefresh(router.refresh, !!stateSnapshot?.currentProfileId, 60_000);
  if (stateSnapshot) {
    return (
      <NotificationsScreenBody
        state={stateSnapshot}
        notificationsReadEnabled
        onMarkNotificationsRead={async (notificationIds) => {
          await markNotificationsReadAction(notificationIds);
        }}
      />
    );
  }

  return <DemoNotificationsScreen />;
}
