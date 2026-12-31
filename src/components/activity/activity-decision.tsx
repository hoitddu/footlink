import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import type { DemoAppState } from "@/lib/types";
import { formatStartAt } from "@/lib/utils";

export type ActivityAction = {
  targetId: string;
  kind: "withdraw" | "accept" | "confirm" | "reject" | "delete" | "dismiss";
};

// Scope the decision to the current viewer and the latest activity snapshot.
// The server still checks ownership, status and capacity during each write.
export function describeDecision(state: DemoAppState, action: ActivityAction) {
  const { kind, targetId } = action;
  const request = state.participationRequests.find((item) => item.id === targetId);
  const matchId = kind === "delete" ? targetId : request?.match_id;
  const match = state.matches.find((item) => item.id === matchId);
  if (!match || !state.currentProfileId) return null;
  const context = { matchId: match.id, name: match.title, startAt: match.start_at };

  if (kind === "delete") {
    if (state.currentProfileId !== match.creator_profile_id || match.status !== "open") return null;
    const requests = state.participationRequests.filter((item) => item.match_id === match.id);
    if (requests.some((item) => item.status === "accepted")) return null;
    return {
      ...context,
      title: "모집을 마감할까요?",
      description: "새 신청을 받지 않고 대기 중인 요청을 모두 거절해요. 이미 확정된 자리는 유지돼요.",
      label: "모집 마감하기",
    };
  }

  if (!request) return null;
  if (kind === "withdraw" || kind === "dismiss") {
    if (request.requester_profile_id !== state.currentProfileId) return null;
    if (kind === "withdraw" && request.status === "pending") {
      return {
        ...context,
        title: "참가 신청을 취소할까요?",
        description: "모집자가 이 신청을 수락할 수 없게 돼요.",
        label: "신청 취소하기",
      };
    }
    if (kind === "dismiss" && ["expired", "withdrawn", "rejected"].includes(request.status)) {
      return {
        ...context,
        title: "이 기록을 내 활동에서 지울까요?",
        description: "내 목록에서만 사라져요. 삭제한 기록은 다시 표시할 수 없어요.",
        label: "기록 삭제하기",
      };
    }
    return null;
  }

  if (
    match.creator_profile_id !== state.currentProfileId ||
    request.host_profile_id !== state.currentProfileId ||
    match.status !== "open"
  ) return null;

  const nickname = state.profiles.find((profile) => profile.id === request.requester_profile_id)?.nickname;
  const participant = nickname ? `${nickname}님` : "신청자";
  if (kind === "reject" && ["pending", "accepted"].includes(request.status)) {
    return {
      ...context,
      title: `${participant}의 신청을 거절할까요?`,
      description: request.status === "accepted"
        ? "신청이 종료돼요. 상대방이 이미 확인한 연락처는 회수할 수 없어요."
        : "신청이 종료되고 상대방의 내 활동에 거절로 표시돼요.",
      label: "신청 거절하기",
    };
  }

  const remaining = match.remaining_slots - request.requested_count;
  if (remaining < 0 || request.requested_count < 1) return null;
  if (kind === "accept" && request.status === "pending") {
    const contact = match.contact_type === "phone"
      ? "내 휴대폰 번호"
      : match.contact_type === "openchat" ? "내 오픈채팅 링크" : "내 연락처";
    return {
      ...context,
      title: `${participant}에게 연락처를 공유할까요?`,
      description: `신청자가 ${contact}를 볼 수 있어요. 연락 후 자리 확정을 눌러야 참가가 확정돼요.`,
      label: "연락처 공유하기",
    };
  }
  if (kind === "confirm" && request.status === "accepted") {
    return {
      ...context,
      title: `${participant}의 참가를 확정할까요?`,
      description: remaining === 0
        ? `${request.requested_count}자리를 확정하면 모집이 마감돼요. 다른 미확정 신청은 모두 종료돼요.`
        : `${request.requested_count}자리를 확정하면 ${remaining}자리가 남아요.`,
      label: "참가 확정하기",
    };
  }
  return null;
}

export function ActivityDecision({
  decision,
  pending,
  error,
  onCancel,
  onConfirm,
}: {
  decision: ReturnType<typeof describeDecision>;
  pending: boolean;
  error: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const blocked = !decision || Boolean(error);
  return (
    <Sheet open onOpenChange={(open) => { if (!open && !pending) onCancel(); }}>
      <SheetContent className={pending ? "[&>button]:hidden" : undefined}>
        <SheetTitle className="text-xl font-bold tracking-tight break-keep wrap-anywhere">
          {pending ? "처리 중이에요" : blocked ? "현재 상태를 확인해 주세요" : decision.title}
        </SheetTitle>
        {decision ? (
          <p className="mt-2 text-sm text-[#50635d] wrap-anywhere">
            {decision.name} · {formatStartAt(decision.startAt)}
          </p>
        ) : null}
        <SheetDescription className="mt-3 text-[15px] leading-6 break-keep text-[#29483f]">
          {pending ? "잠시만 기다려 주세요." : blocked ? (
            <span role="alert">{error || "신청 상태가 바뀌었어요. 내 활동을 새로 불러와 주세요."}</span>
          ) : decision.description}
        </SheetDescription>
        <div className="mt-6 grid grid-cols-[1fr_1.65fr] gap-2">
          <Button type="button" variant="secondary" disabled={pending} onClick={onCancel}>
            돌아가기
          </Button>
          <Button
            type="button"
            disabled={pending}
            className="px-2"
            onClick={blocked ? () => window.location.reload() : onConfirm}
          >
            {pending ? "처리 중…" : blocked ? "다시 불러오기" : decision.label}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
