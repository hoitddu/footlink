import { CalendarDays } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import type { DemoAppState } from "@/lib/types";
import { hasVacancy, hasRoleSpace, canReopen, roleLabel } from "@/lib/recruitment";
import { contactWindow } from "@/lib/lifecycle";
import { formatStartAt } from "@/lib/utils";

export type ActivityAction = {
  targetId: string;
  kind: "withdraw" | "accept" | "confirm" | "reject" | "delete" | "dismiss" | "requestCancel" | "approveCancel" | "cancelGame" | "reopen";
};

// Scope the decision to the current viewer and the latest activity snapshot.
// The server still checks ownership, status and capacity during each write.
export function describeDecision(state: DemoAppState, action: ActivityAction, now = Date.now()) {
  const { kind, targetId } = action;
  const request = state.participationRequests.find((item) => item.id === targetId);
  const matchId = kind === "delete" || kind === "cancelGame" || kind === "reopen" ? targetId : request?.match_id;
  const match = state.matches.find((item) => item.id === matchId);
  if (!match || !state.currentProfileId) return null;
  const context = { matchId: match.id, name: match.title, startAt: match.start_at };

  if (kind !== "dismiss" && !(Date.parse(match.start_at) > now)) return null;
  if (kind === "cancelGame") {
    if (state.currentProfileId !== match.creator_profile_id || !["open", "matched"].includes(match.status)) return null;
    const participants = state.participationRequests.filter((row) => row.match_id === match.id &&
      ["pending", "accepted", "confirmed"].includes(row.status));
    const confirmed = participants.filter((row) => row.status === "confirmed").length;
    return {
      ...context,
      title: "경기 전체를 취소할까요?",
      description: `확정 ${confirmed}명과 미확정 ${participants.length - confirmed}명의 신청이 모두 종료돼요. 취소 사실은 앱 알림에 표시돼요. 이미 받은 참가비가 있다면 직접 환불해야 해요. 이 작업은 되돌릴 수 없어요.`,
      label: "경기 전체 취소",
    };
  }
  if (kind === "reopen") {
    if (state.currentProfileId !== match.creator_profile_id || !canReopen(match, now)) return null;
    return {
      ...context,
      title: "빈자리를 다시 모집할까요?",
      description: "기존 경기 링크와 확정 명단은 그대로 유지돼요. 마감 때 종료된 신청은 자동으로 복구되지 않아요.",
      label: "다시 모집하기",
    };
  }
  if (kind === "delete") {
    if (state.currentProfileId !== match.creator_profile_id || match.status !== "open") return null;
    const requests = state.participationRequests.filter((item) => item.match_id === match.id);
    if (requests.some((item) => item.status === "accepted")) return null;
    return {
      ...context,
      title: "모집을 마감할까요?",
      description: "새 신청은 닫고 대기 요청은 모두 거절해요. 확정된 자리는 유지되고 경기는 예정대로 진행돼요.",
      label: "모집 마감하기",
    };
  }

  if (!request) return null;
  if (kind === "requestCancel") {
    if (state.currentProfileId !== request.requester_profile_id || request.status !== "confirmed" ||
        request.cancellation_requested_at || !["open", "matched"].includes(match.status)) return null;
    return {
      ...context,
      title: "참가 취소를 요청할까요?",
      description: "승인 전까지 자리는 유지돼요. 30분이 지나거나 경기 시작이 2시간 이내라면 운영자에게 문의해 주세요.",
      label: "취소 요청 보내기",
    };
  }
  if (kind === "approveCancel") {
    if (state.currentProfileId !== match.creator_profile_id || request.host_profile_id !== state.currentProfileId ||
        request.status !== "confirmed" || !request.cancellation_requested_at ||
        !["open", "matched"].includes(match.status)) return null;
    const name = state.profiles.find((item) => item.id === request.requester_profile_id)?.nickname ?? "참가자";
    const reopen = match.status === "open" || !hasVacancy(match);
    const returned = request.request_role === "team" ? "상대팀 1팀을 다시 모집해요." :
      request.request_role ? roleLabel(request.request_role) + " 자리를 다시 모집해요." :
      `모집 가능한 자리가 ${match.remaining_slots + request.requested_count}개로 늘어나요.`;
    return {
      ...context,
      title: `${name}님의 취소를 승인할까요?`,
      description: `참가 확정이 취소돼요. ${reopen ? returned : "직접 마감한 경기는 다시 모집하기를 눌러야 열려요."} 참가비는 자동 환불되지 않아요.`,
      label: "참가 취소 승인",
    };
  }
  if (request.status === "accepted" && contactWindow(request, match).deadline <= now) return null;
  if (kind === "withdraw" || kind === "dismiss") {
    if (request.requester_profile_id !== state.currentProfileId) return null;
    if (kind === "withdraw" && ["pending", "accepted"].includes(request.status)) {
      return {
        ...context,
        title: "참가 신청을 취소할까요?",
        description: "확정 전 신청을 바로 철회해요.",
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

  const role = request.request_role;
  const remaining = match.remaining_slots - (role === "team" ? 0 : request.requested_count);
  const teamOpen = role !== "team" && match.team_remaining;
  if (match.on_hold || !hasRoleSpace(match, role, request.requested_count) || request.requested_count < 1) return null;
  if (kind === "accept" && request.status === "pending" && request.single_step === false) {
    return {
      ...context,
      title: `${participant}의 이전 신청을 검토할까요?`,
      description: "이전 신청은 검토 시작 후 60분 또는 경기 시작 중 더 이른 시각까지 확정해야 해요. 연락처는 확정 후에만 보여요.",
      label: "검토 시작하기",
    };
  }
  if (kind === "confirm" && (request.status === "accepted" ||
      (request.status === "pending" && request.single_step !== false))) {
    const contact = match.contact_type === "phone" ? "내 휴대폰 번호" : "내 오픈채팅 링크";
    return {
      ...context,
      title: `${participant}의 참가를 확정할까요?`,
      description: (role ? roleLabel(role) + " 신청입니다. " : "") + `확정하면 이 참가자에게 ${contact}가 공개돼요. 이미 복사한 연락처는 회수할 수 없어요. ` +
        (remaining === 0 && !teamOpen ? "모집이 마감되고 다른 미확정 신청은 모두 종료돼요." :
          [remaining > 0 && `${remaining}자리가 남아요.`, teamOpen && "상대팀 모집은 계속돼요."].filter(Boolean).join(" ")),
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
        <SheetTitle className="text-[21px] font-extrabold tracking-tight text-[#101828] break-keep wrap-anywhere">
          {pending ? "처리 중이에요" : blocked ? "현재 상태를 확인해 주세요" : decision.title}
        </SheetTitle>
        {decision ? (
          <div className="mt-4 flex items-center gap-3 rounded-[14px] bg-[#f4f6fa] p-3">
            <CalendarDays aria-hidden="true" className="size-5 shrink-0 text-[#244ff1]" />
            <div className="min-w-0 text-[14px] leading-5">
              <p className="font-bold text-[#101828] wrap-anywhere">{decision.name}</p>
              <time className="font-medium tabular-nums text-[#556277]" dateTime={decision.startAt}>{formatStartAt(decision.startAt)}</time>
            </div>
          </div>
        ) : null}
        <SheetDescription className="mt-4 text-[15px] leading-6 break-keep text-[#394862]">
          {pending ? "잠시만 기다려 주세요." : blocked ? (
            <span role="alert">{error || "신청 상태가 바뀌었어요. 내 활동을 새로 불러와 주세요."}</span>
          ) : decision.description}
        </SheetDescription>
        <div className="mt-6 grid grid-cols-[minmax(0,1fr)_minmax(0,1.65fr)] gap-2">
          <Button type="button" variant="secondary" className="px-1.5 whitespace-normal" disabled={pending} onClick={onCancel}>
            돌아가기
          </Button>
          <Button
            type="button"
            disabled={pending}
            className="px-2 whitespace-normal"
            onClick={blocked ? () => window.location.reload() : onConfirm}
          >
            {pending ? "처리 중…" : blocked ? "다시 불러오기" : decision.label}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
