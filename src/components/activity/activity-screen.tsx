"use client";

import { unwrapAction } from "@/lib/errors";

import { useVisibleRefresh } from "@/components/app/use-visible-refresh";
import { RefreshCw, AlarmClock, CalendarCheck2, CheckCircle2, ChevronDown, Clock3, Search, ShieldAlert, UsersRound } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { canReopen, hasRoleSpace, hasVacancy, roleLabel, roleSummary, vacancyLabel } from "@/lib/recruitment";
import { cancelMatchAction, reopenMatchAction } from "@/app/actions/matches";
import {
  acceptParticipationAction,
  requestCancellationAction,
  cancelParticipationConfirmationAction,
  cancelEntireMatchAction,
  confirmParticipationAction,
  dismissParticipationRequestAction,
  rejectParticipationAction,
  withdrawParticipationAction,
} from "@/app/actions/requests";
import { ActivityFilterButton, EmptyActivity } from "@/components/activity/activity-controls";
import { ActivityDecision, describeDecision, type ActivityAction } from "@/components/activity/activity-decision";
import { DemoIdentitySwitcher } from "@/components/app/demo-identity-switcher";
import { FlashBanner } from "@/components/app/flash-banner";
import { ScreenHeader } from "@/components/app/screen-header";
import { TrustSummary } from "@/components/match/trust-summary";
import { HostGameLink } from "@/components/app/host-game-link";
import { ShareMatch } from "@/components/app/share-match";
import { Badge } from "@/components/ui/badge";
import { JoinProgress, MatchTicket } from "@/components/activity/match-ticket";
import { Button } from "@/components/ui/button";
import type { AppDataSource } from "@/lib/app-config";
import { fetchActivitySnapshot } from "@/lib/activity-snapshot-client";
import {
  cn,
  formatAgeBand,
  formatFee,
  formatSkillLevel,
  formatStartAt,
} from "@/lib/utils";
import { ContactButton, useContactAccess, useLifecycleClock } from "@/components/activity/contact-access";
import { contactWindow, participationHistory, projectLifecycle } from "@/lib/lifecycle";
import { useDemoApp } from "@/lib/demo-state/provider";
import {
  getHostedMatches,
  getInboundRequestsForMatch,
  getParticipationStatusLabel,
  getParticipationStatusTone,
  getParticipationSummary,
  getProfileById,
} from "@/lib/demo-state/selectors";
import { getUserFacingErrorMessage } from "@/lib/errors";
import type { DemoAppState, Match, ParticipationRequest } from "@/lib/types";

type ActivityTab = "requests" | "listings";
type ActivityFlash =
  | "created"
  | "requested"
  | "accepted"
  | "confirmed"
  | "rejected"
  | "withdrawn"
  | "cleared"
  | "deleted";
type PendingActivityAction = ActivityAction | null;

const actionResults = {
  requestCancel: "모집자에게 취소 요청을 보냈어요. 승인 전까지 참가 확정이 유지돼요.",
  approveCancel: "참가 취소를 승인했어요.",
  cancelGame: "경기를 취소하고 참가자와 신청자에게 앱 알림을 남겼어요.",
  accept: "검토를 시작했어요. 표시된 기한 내에 확정해 주세요.",
  confirm: "참가를 확정하고 남은 자리를 반영했어요.",
  reject: "신청을 거절했어요.",
  withdraw: "참가 신청을 취소했어요.",
  dismiss: "내 활동에서 기록을 삭제했어요.",
  delete: "모집을 마감했어요.",
  reopen: "기존 경기 링크로 다시 모집해요.",
};

function isOpenRequest(request: ParticipationRequest) {
  return ["pending", "accepted", "confirmed"].includes(request.status);
}

function isDismissibleRequest(request: ParticipationRequest) {
  return ["rejected", "withdrawn", "expired"].includes(request.status);
}

function ActivityLoadingState({
  loadError,
  onRetry,
}: {
  loadError: string;
  onRetry: () => void;
}) {
  return (
    <div className="space-y-4">
      <ScreenHeader />
      <h1 className="sr-only">내 활동</h1>
      {loadError ? (
        <section className="surface-card p-6 text-center">
          <p role="alert" className="mb-4 text-sm font-semibold text-[#a32d26]">
            {loadError}
          </p>
          <Button type="button" onClick={onRetry}>다시 불러오기</Button>
        </section>
      ) : (
        <section role="status" className="surface-card space-y-3 p-5">
          <p className="text-sm font-semibold text-muted">내 활동을 불러오는 중이에요</p>
          <div className="h-4 w-2/3 rounded-full bg-[#e3e8f2] motion-safe:animate-pulse" />
          <div className="h-4 w-1/2 rounded-full bg-[#eef1f7] motion-safe:animate-pulse" />
        </section>
      )}
    </div>
  );
}

function ContactDeadline({ match, request, now, host = false }: {
  match: Match; request: ParticipationRequest; now: number; host?: boolean;
}) {
  if (request.status !== "accepted") return null;
  const { deadline, reminder } = contactWindow(request, match);
  return (
    <div className="mt-3 flex items-start gap-2 rounded-xl bg-[#fff5df] p-3 text-[13px] leading-5 break-keep text-[#79450b]">
      <AlarmClock aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <p>
        {host && now >= reminder ? "검토 후 30분이 지났어요. " : null}
        <strong>{formatStartAt(new Date(deadline).toISOString())}</strong>까지 확정되지 않으면 신청이 종료돼요.
      </p>
    </div>
  );
}

function SafetyLink({ matchId, target }: { matchId: string; target: string }) {
  return (
    <Link href={`/safety?match=${encodeURIComponent(matchId)}&target=${encodeURIComponent(target)}&from=activity`}
      className="inline-flex min-h-11 items-center gap-1 text-[13px] font-medium text-muted hover:underline">
      <ShieldAlert aria-hidden="true" className="size-4" />신고·차단
    </Link>
  );
}

function MyJoinCard({
  state,
  match,
  request,
  highlighted,
  onWithdraw,
  onCancelRequest,
  now,
  live,
  withdrawPending,
}: {
  state: DemoAppState;
  match: Match;
  request: ParticipationRequest;
  highlighted: boolean;
  onWithdraw: () => void;
  onCancelRequest: () => void;
  now: number;
  live: boolean;
  withdrawPending: boolean;
}) {
  const host = getProfileById(state, request.host_profile_id);
  const canWithdraw = ["pending", "accepted"].includes(request.status);
  const confirmed = request.status === "confirmed";
  const shared = confirmed && !match.on_hold;
  const access = useContactAccess(state.currentProfileId, request, match, now, live);
  const contactActions = access.actions;
  const StatusIcon = confirmed && !request.cancellation_requested_at ? CheckCircle2 : Clock3;
  const status = confirmed && request.cancellation_requested_at ? "참가 확정 · 취소 요청 중" : confirmed ? "참가 확정" : request.status === "accepted" ? "검토 중 · 확정 대기" : "모집자 확인 대기";

  return (
    <article
      data-activity-highlight={highlighted || undefined}
      className={cn(
        "surface-card min-w-0 scroll-mt-[var(--app-sticky-top)] p-5 transition sm:p-6",
        highlighted && "outline-2 outline-offset-2 outline-accent",
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[13px] leading-4 font-bold",
          confirmed && !request.cancellation_requested_at ? "bg-accent-soft text-accent" : "bg-[#fff1dc] text-[#8a4c11]")}>
          <StatusIcon aria-hidden className="size-[15px] shrink-0" />
          {status}
        </span>
        <span className="ml-auto text-sm font-bold tabular-nums">
          {requestCost(match, request)}
        </span>
      </div>
      <MatchTicket match={match} />
      {match.on_hold && <p role="status" className="mt-3 rounded-xl bg-amber-50 p-3 text-sm font-semibold text-amber-950">
        운영자가 확인 중이에요. 재개 안내 전에는 방문하지 마세요. <Link className="underline" href="/safety">운영자 문의</Link>
      </p>}
      <JoinProgress status={request.status} />
      {confirmed && match.status === "matched" && !match.on_hold && !request.cancellation_requested_at && Date.parse(match.start_at) > now &&
        <p className="mt-2 text-sm text-accent">모집이 마감됐어요. 경기는 예정대로 진행돼요.</p>}
      <p className="mt-4 text-[13px] leading-5 text-muted wrap-anywhere">
        모집자 <strong className="text-foreground">{host?.nickname ?? "미등록"}</strong>
        <span className="mx-2 text-[#a1abba]" aria-hidden="true">/</span>
        {getParticipationSummary(request)}
      </p>
      <ContactDeadline request={request} match={match} now={now} />
      {confirmed && request.cancellation_requested_at ? (
        <p className="mt-2 text-sm text-[#a32d26]">
          {Date.parse(match.start_at) <= now
            ? "경기 전에 요청한 취소가 처리 중이에요. 승인 전까지 출석 집계에서 제외돼요."
            : "승인 전까지 자리가 유지돼요. 30분이 지나거나 시작이 2시간 이내라면 운영자에게 문의해 주세요."}
          {live && <Link className="ml-2 inline-block py-2 underline" href={`/safety?match=${match.id}&target=${request.host_profile_id}&from=activity`}>운영자 문의</Link>}
        </p>
      ) : null}
      {shared && Date.parse(match.start_at) > now && !contactActions.length ? (
        <p className="mt-2 text-sm leading-6 break-keep text-[#a32d26]">
          공유된 연락처를 확인할 수 없어요. 내 활동을 다시 불러와 주세요.
        </p>
      ) : request.status === "accepted" ? (
        <p className="mt-2 text-sm font-semibold leading-6 break-keep text-accent">
          모집자가 확정하면 연락할 수 있어요.
        </p>
      ) : null}

      {request.host_note ? (
        <p className="mt-3 rounded-2xl bg-surface-strong px-3.5 py-3 text-sm leading-6 text-muted wrap-anywhere">
          {request.host_note}
        </p>
      ) : null}

      {access.error && <p role="alert" className="mt-2 text-sm text-[#a32d26]">{access.error}</p>}
      {contactActions.length > 0 || canWithdraw ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {contactActions.map((action) => (
            <ContactButton key={action.kind} access={access} action={action}
              className="min-h-12 min-w-fit flex-1 px-2" size="sm" variant="default" />
          ))}
          {canWithdraw ? (
            <Button
              className={cn("min-h-11 whitespace-normal", contactActions.length === 0 && "flex-1")}
              size="sm"
              type="button"
              variant="secondary"
              onClick={onWithdraw}
              disabled={withdrawPending}
            >
              {withdrawPending
                ? "\uC694\uCCAD \uCDE8\uC18C \uC911..."
                : "\uC694\uCCAD \uCDE8\uC18C"}
            </Button>
          ) : null}
        </div>
      ) : null}
      {confirmed && !request.cancellation_requested_at ? (
        <Button type="button" className="mt-3 w-full whitespace-normal" variant="secondary"
          onClick={onCancelRequest} disabled={withdrawPending}>참가 취소 요청</Button>
      ) : null}
      {live ? <SafetyLink matchId={match.id} target={request.host_profile_id} /> : null}
    </article>
  );
}

function ClosedRequestRow({
  match,
  request,
  highlighted,
  dismissPending,
  live,
  onDismiss,
}: {
  match: Match;
  request: ParticipationRequest;
  highlighted: boolean;
  dismissPending: boolean;
  live: boolean;
  onDismiss: () => void;
}) {
  return (
    <article
      data-activity-highlight={highlighted || undefined}
      className={cn(
        "min-w-0 scroll-mt-[var(--app-sticky-top)] rounded-[14px] bg-surface-strong p-3.5 transition",
        highlighted && "outline-2 outline-offset-2 outline-accent",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={getParticipationStatusTone(request.status)}>
              {getParticipationStatusLabel(request.status)}
            </Badge>
          </div>
          <p className="mt-2 text-sm font-semibold text-foreground wrap-anywhere">
            {match.title}
          </p>
          <p className="mt-1 text-[13px] text-muted">
            {formatStartAt(match.start_at)} · {requestCost(match, request)}
          </p>
          {match.status === "cancelled" && request.status === "expired" && (
            <p className="mt-2 text-sm font-semibold text-[#a32d26]">경기가 취소됐어요. 경기장에 방문하지 마세요.</p>
          )}
          {request.host_note && !(match.status === "cancelled" && request.status === "expired") ? (
            <p className="mt-2 wrap-anywhere text-[13px] leading-5 text-muted">
              {request.host_note}
            </p>
          ) : null}
          {live && <SafetyLink matchId={match.id} target={request.host_profile_id} />}
        </div>
        <Button
          className="min-h-11 shrink-0 px-3"
          size="sm"
          type="button"
          variant="secondary"
          onClick={onDismiss}
          disabled={dismissPending}
        >
          {dismissPending ? "\uC0AD\uC81C \uC911..." : "\uC0AD\uC81C"}
        </Button>
      </div>
    </article>
  );
}

function PendingRequestRow({
  request,
  requesterName,
  requesterMeta,
  pendingAction,
  disabled,
  onAccept,
  onReject,
  live,
}: {
  live: boolean;
  request: ParticipationRequest;
  requesterName: string;
  requesterMeta: string | null;
  pendingAction: PendingActivityAction;
  disabled: boolean;
  onAccept: () => void;
  onReject: () => void;
}) {
  return (
    <div className="border-t border-border pt-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[16px] font-extrabold tracking-tight text-foreground wrap-anywhere">
            {requesterName}
          </p>
          <p className="mt-1 text-[13px] leading-5 text-muted">
            {getParticipationSummary(request)}{requesterMeta && <> · {requesterMeta}</>}
          </p>
          {request.message ? (
            <p className="mt-2 wrap-anywhere text-[13px] leading-5 text-muted">
              {request.message}
            </p>
          ) : null}
        </div>
        <Badge className="shrink-0 rounded-lg bg-[#fff1dc] text-[#8a4c11]">확인 대기</Badge>
      </div>

      {live && <TrustSummary matchId={request.match_id} requestId={request.id} />}
      {live ? <SafetyLink matchId={request.match_id} target={request.requester_profile_id} /> : null}
      {disabled && !pendingAction ? (
        <p className="mt-2 text-sm text-[#a32d26]">지금은 참가를 확정할 수 없어요. 경기 상태와 남은 자리를 확인하세요.</p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          className="min-h-12 min-w-fit flex-1 px-2 whitespace-normal"
          size="sm"
          type="button"
          variant="subtle"
          onClick={onReject}
          disabled={Boolean(pendingAction)}
        >
          {pendingAction?.targetId === request.id &&
          pendingAction.kind === "reject"
            ? "\uAC70\uC808 \uC911..."
            : "\uAC70\uC808"}
        </Button>
        <Button
          className="min-h-12 min-w-fit flex-1 px-2 whitespace-normal"
          size="sm"
          type="button"
          onClick={onAccept}
          disabled={disabled}
        >
          {pendingAction?.targetId === request.id &&
          (pendingAction.kind === "accept" || pendingAction.kind === "confirm")
            ? "처리 중…" : request.single_step === false ? "검토 시작" : "참가 확정"}
        </Button>
      </div>
    </div>
  );
}

function ConnectedRequestRow({
  request,
  requesterName,
  requesterMeta,
  pendingAction,
  canConfirm,
  onApprove,
  match,
  live,
  now,
  onConfirm,
  onReject,
}: {
  request: ParticipationRequest;
  requesterName: string;
  requesterMeta: string | null;
  pendingAction: PendingActivityAction;
  canConfirm: boolean;
  onApprove: () => void;
  match: Match;
  live: boolean;
  now: number;
  onConfirm: () => void;
  onReject: () => void;
}) {
  const statusLabel = request.status === "confirmed" ? "참가 확정" : "확정 대기";
  const confirmPending =
    pendingAction?.targetId === request.id && pendingAction.kind === "confirm";
  const rejectPending =
    pendingAction?.targetId === request.id && pendingAction.kind === "reject";
  const actionDisabled = Boolean(pendingAction);

  return (
    <div className="border-t border-border pt-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[16px] font-extrabold tracking-tight text-foreground wrap-anywhere">
            {requesterName}
          </p>
          <p className="mt-1 text-[13px] leading-5 text-muted">
            {getParticipationSummary(request)}{requesterMeta && <> · {requesterMeta}</>}
          </p>
        </div>
        <Badge className={cn("shrink-0 rounded-lg", request.status === "confirmed" ? "bg-accent-soft text-accent" : "bg-[#fff1dc] text-[#8a4c11]")}>
          {statusLabel}
        </Badge>
      </div>

      {live ? <SafetyLink matchId={request.match_id} target={request.requester_profile_id} /> : null}
      <ContactDeadline request={request} match={match} now={now} host />
      {request.status === "confirmed" && request.cancellation_requested_at ? (
        <div className="mt-2 rounded-xl bg-[#fff5df] p-3">
          <p className="mb-2 text-sm font-semibold text-[#704317]">참가자가 취소를 요청했어요.</p>
          <Button type="button" className="w-full" size="sm" onClick={onApprove} disabled={actionDisabled}>
            취소 승인
          </Button>
        </div>
      ) : null}
      {request.status === "accepted" && !canConfirm ? (
        <p className="mt-2 text-sm text-[#a32d26]">지금은 참가를 확정할 수 없어요. 경기 상태와 남은 자리를 확인하세요.</p>
      ) : null}
      {request.status === "accepted" ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            className="min-h-12 min-w-fit flex-1 px-2 whitespace-normal"
            size="sm"
            type="button"
            variant="subtle"
            onClick={onReject}
            disabled={actionDisabled}
          >
            {rejectPending ? "\uAC70\uC808 \uC911..." : "\uAC70\uC808"}
          </Button>
          <Button
            className="min-h-12 min-w-fit flex-1 px-2 whitespace-normal"
            size="sm"
            type="button"
            onClick={onConfirm}
            disabled={actionDisabled || !canConfirm}
          >
            {confirmPending ? "\uC790\uB9AC \uD655\uC815 \uC911..." : "\uC790\uB9AC \uD655\uC815"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function HostSpotCard({
  state,
  match,
  requests,
  highlighted,
  pendingAction,
  onAccept,
  onConfirm,
  onReject,
  onDelete,
  onReopen,
  onCancelGame,
  onApprove,
  live,
  now,
}: {
  onCancelGame: () => void;
  onApprove: (id: string) => void;
  live: boolean;
  now: number;
  state: DemoAppState;
  match: Match;
  requests: ParticipationRequest[];
  highlighted: boolean;
  pendingAction: PendingActivityAction;
  onAccept: (requestId: string) => void;
  onConfirm: (requestId: string) => void;
  onReject: (requestId: string) => void;
  onReopen: () => void;
  onDelete: () => void;
}) {
  const pendingRequests = requests.filter(
    (request) => request.status === "pending",
  );
  const acceptedRequests = requests.filter((request) => request.status === "accepted");
  const confirmedRequests = requests.filter((request) => request.status === "confirmed");
  const connectedRequests = requests.filter((request) =>
    ["accepted", "confirmed"].includes(request.status),
  );
  const closedRequests = requests.filter((request) =>
    ["rejected", "withdrawn", "expired"].includes(request.status),
  );
  const deletePending =
    pendingAction?.targetId === match.id && pendingAction.kind === "delete";
  const canDelete = !match.on_hold && acceptedRequests.length === 0 && match.status === "open";
  const isRecruitmentClosed = match.on_hold || match.status !== "open";

  return (
    <article
      data-activity-highlight={highlighted || undefined}
      className={cn(
        "surface-card min-w-0 scroll-mt-[var(--app-sticky-top)] p-5 transition sm:p-6",
        highlighted && "outline-2 outline-offset-2 outline-accent",
      )}
    >
      <div className="flex min-h-11 flex-wrap items-center gap-2">
        <h2 className="mr-1 text-lg font-extrabold tracking-tight">모집 현황</h2>
        <span className={cn("rounded-lg px-2 py-1 text-[13px] leading-4 font-bold tabular-nums",
          isRecruitmentClosed ? "bg-[#e9edf5] text-muted" : "bg-accent-soft text-accent")}>
          {match.on_hold ? "운영 확인 중" : isRecruitmentClosed ? "모집 마감" : match.team_remaining ? vacancyLabel(match) : <><span>{match.remaining_slots}자리</span> 남음</>}
        </span>
        {canReopen(match, now) && (
          <Button className="ml-auto" size="sm" type="button" onClick={onReopen} disabled={Boolean(pendingAction)}>다시 모집하기</Button>
        )}
        {canDelete ? (
          <Button
            className="ml-auto min-h-11 px-2 text-sm font-semibold"
            size="sm"
            type="button"
            variant="ghost"
            onClick={onDelete}
            disabled={Boolean(pendingAction)}
          >
            {deletePending ? "마감 중..." : "모집 마감"}
          </Button>
        ) : null}
      </div>
      <MatchTicket match={match} />
      {match.on_hold && <p role="status" className="mt-3 rounded-xl bg-amber-50 p-3 text-sm font-semibold text-amber-950">
        운영자가 확인 중이에요. 재개 안내 전에는 방문하지 마세요. <Link className="underline" href="/safety">운영자 문의</Link>
      </p>}
      {!match.on_hold && (
        <nav aria-label={match.title + " 모집 관리"} className="mt-1 flex flex-wrap items-center gap-x-4 text-sm font-bold text-accent">
          {!isRecruitmentClosed && hasVacancy(match) && !roleSummary(match) && match.team_fee == null && (
            <span className="mr-auto text-[13px] font-medium text-muted">
              1인 <strong className="ml-1 text-[15px] text-foreground">{match.fee ? formatFee(match.fee) : "무료"}</strong>
            </span>
          )}
          {!isRecruitmentClosed && !requests.length && (
            <Link prefetch={false} className="inline-flex min-h-11 items-center" href={"/create?edit=" + encodeURIComponent(match.id)}>모집 글 수정</Link>
          )}
          <Link prefetch={false} className="inline-flex min-h-11 items-center" href={"/create?copy=" + encodeURIComponent(match.id)}>복사해서 새 모집</Link>
        </nav>
      )}
      {(roleSummary(match) || match.team_fee != null) && (
        <div className="space-y-1 text-sm font-semibold">
          {match.total_slots > 0 && <p>개인 {match.remaining_slots}/{match.total_slots}자리 · 1인 {match.fee ? formatFee(match.fee) : "무료"}</p>}
          {roleSummary(match) && <p className="text-muted">{roleSummary(match)}</p>}
          {match.team_fee != null && <p>상대팀 {match.team_remaining ? "1팀 남음" : "마감"} · 팀당 {match.team_fee ? formatFee(match.team_fee) : "무료"}</p>}
        </div>
      )}
      {live && !isRecruitmentClosed && hasVacancy(match) && <HostGameLink matchId={match.id} />}
      {!isRecruitmentClosed && hasVacancy(match) ? (
        <div className="mt-2 empty:hidden">
          <ShareMatch match={match} />
        </div>
      ) : null}

      {requests.length > 0 ? (
        <dl className="mt-3 grid grid-cols-3 divide-x divide-border rounded-2xl bg-surface-strong py-3 text-center">
          {[
            { label: "대기", count: pendingRequests.length + acceptedRequests.length },
            { label: "확정", count: confirmedRequests.length },
            { label: "종료", count: closedRequests.length },
          ].map(({ label, count }) => (
            <div key={label}>
              <dt className="text-[13px] font-medium text-muted">{label}</dt>
              <dd className={cn("mt-1 text-[22px] leading-6 font-extrabold tabular-nums", count > 0 ? "text-accent" : "text-muted")}>{count}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {pendingRequests.length > 0 || acceptedRequests.length > 0 ? (
        <p className="mt-3 text-[13px] leading-5 break-keep text-muted">
          <strong className="text-accent">참가 확정</strong>을 누르면 한 자리가 차감되고 해당 참가자에게만 연락처가 공개돼요.
        </p>
      ) : null}

      {pendingRequests.length > 0 ? (
        <div className="mt-5 space-y-4">
          <h3 className="text-lg font-extrabold tracking-tight">확인할 신청 {pendingRequests.length}건</h3>
          {pendingRequests.map((request) => {
            const requester = getProfileById(
              state,
              request.requester_profile_id,
            );
            const requesterMeta = requester
              ? `${formatSkillLevel(requester.skill_level)} / ${formatAgeBand(requester.age)}`
              : null;

            return (
              <PendingRequestRow
                key={request.id}
                request={request}
                requesterName={[requester?.nickname ?? "참가자", request.request_role && roleLabel(request.request_role)].filter(Boolean).join(" · ")}
                requesterMeta={requesterMeta}
                pendingAction={pendingAction}
                disabled={
                  Boolean(pendingAction) || isRecruitmentClosed ||
                  !hasRoleSpace(match, request.request_role, request.requested_count)
                }
                live={live}
                onAccept={() => request.single_step === false ? onAccept(request.id) : onConfirm(request.id)}
                onReject={() => onReject(request.id)}
              />
            );
          })}
        </div>
      ) : requests.length === 0 ? (
        <div className="mt-3 rounded-2xl bg-surface-strong px-4 py-3 text-sm text-muted">
          {
            "\uC544\uC9C1 \uB4E4\uC5B4\uC628 \uC694\uCCAD\uC774 \uC5C6\uC2B5\uB2C8\uB2E4."
          }
        </div>
      ) : null}

      {connectedRequests.length > 0 ? (
        <div className="mt-5 space-y-4">
          <p className="text-lg font-extrabold tracking-tight">
            {"\uC5F0\uB77D \uBC0F \uD655\uC815"}
          </p>
          {connectedRequests.map((request) => {
            const requester = getProfileById(
              state,
              request.requester_profile_id,
            );
            const requesterMeta = requester
              ? `${formatSkillLevel(requester.skill_level)} / ${formatAgeBand(requester.age)}`
              : null;

            return (
              <ConnectedRequestRow
                key={request.id}
                request={request}
                requesterName={[requester?.nickname ?? "참가자", request.request_role && roleLabel(request.request_role)].filter(Boolean).join(" · ")}
                requesterMeta={requesterMeta}
                pendingAction={pendingAction}
                canConfirm={!isRecruitmentClosed && hasRoleSpace(match, request.request_role, request.requested_count)}
                onApprove={() => onApprove(request.id)}
                match={match}
                live={live}
                now={now}
                onConfirm={() => onConfirm(request.id)}
                onReject={() => onReject(request.id)}
              />
            );
          })}
        </div>
      ) : null}
      {closedRequests.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer py-3 font-semibold">종료된 신청 {closedRequests.length}건</summary>
          {closedRequests.map((row) => (
            <div className="border-t border-border py-2 wrap-anywhere" key={row.id}>
              {getProfileById(state, row.requester_profile_id)?.nickname ?? "신청자"} · {getParticipationStatusLabel(row.status)}
              {row.host_note && <p className="mt-1 text-muted">{row.host_note}</p>}
              {live && <SafetyLink matchId={match.id} target={row.requester_profile_id} />}
            </div>
          ))}
        </details>
      )}
      <Button type="button" variant="ghost" className="mt-3 w-full whitespace-normal border-t border-border pt-3 text-[13px] font-semibold text-[#a5332b] hover:bg-[#fff4f2]"
        onClick={onCancelGame} disabled={Boolean(pendingAction)}>경기 전체 취소</Button>
    </article>
  );
}

function ActivityScreenBody({
  flash,
  initialTab = "requests",
  highlight,
  state: snapshot,
  onWithdraw,
  onAccept,
  onConfirm,
  onReject,
  onDismiss,
  onDelete,
  onReopen,
  onRequestCancel,
  onApproveCancel,
  onCancelGame,
  showDemoIdentitySwitcher,
  refresh,
}: {
  refresh?: { at: string; busy: boolean; run: () => void };
  flash?: ActivityFlash;
  initialTab?: ActivityTab;
  highlight?: string;
  state: DemoAppState;
  onWithdraw: (requestId: string) => Promise<void>;
  onAccept: (requestId: string) => Promise<void>;
  onConfirm: (requestId: string) => Promise<void>;
  onReject: (requestId: string) => Promise<void>;
  onDismiss: (requestId: string) => Promise<void>;
  onReopen: (matchId: string) => Promise<void>;
  onDelete: (matchId: string) => Promise<void>;
  onRequestCancel: (id: string) => Promise<void>;
  onApproveCancel: (id: string) => Promise<void>;
  onCancelGame: (id: string) => Promise<void>;
  showDemoIdentitySwitcher: boolean;
}) {
  const [activeTab, setActiveTab] = useState<ActivityTab>(initialTab);
  const [review, setReview] = useState<PendingActivityAction>(null);
  const [pendingAction, setPendingAction] = useState<PendingActivityAction>(null);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState<ActivityAction | null>(null);
  const [resolvedHighlight, setHighlight] = useState(highlight);
  const inFlight = useRef(false);
  const activity = useRef<HTMLDivElement>(null);
  const { state, clock, setClock } = useLifecycleClock(snapshot);
  const decision = review ? describeDecision(state, review, clock) : null;
  const myRequests = participationHistory(state, clock);
  const hostedMatches = getHostedMatches(state);
  const openRequests = myRequests.filter(isOpenRequest);
  const dismissibleClosedRequests = myRequests.filter(isDismissibleRequest);

  useEffect(() => {
    if (!highlight) return;
    activity.current?.querySelector("[data-activity-highlight]")?.scrollIntoView({ block: "nearest" });
  }, [highlight, initialTab]);

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), 3500);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  function updateActivity(tab: ActivityTab, nextHighlight?: string) {
    setActiveTab(tab);
    setHighlight(nextHighlight);
    const params = new URLSearchParams({ tab });
    if (nextHighlight) params.set("highlight", nextHighlight);
    window.history.replaceState(null, "", `/activity?${params}`);
  }

  function handleTabChange(tab: ActivityTab) {
    setFeedback(null);
    updateActivity(tab);
  }

  function ask(action: ActivityAction) {
    if (inFlight.current) return;
    setError("");
    setFeedback(null);
    setReview(action);
  }

  async function submitDecision() {
    if (!review || !decision || inFlight.current || error) return;
    const now = Date.now();
    if (!describeDecision(projectLifecycle(snapshot, now), review, now)) {
      setClock(now);
      setError("신청 기한이 지났거나 상태가 변경됐어요. 내 활동을 다시 확인해 주세요.");
      return;
    }
    const handlers = {
      requestCancel: onRequestCancel,
      approveCancel: onApproveCancel,
      cancelGame: onCancelGame,
      accept: onAccept,
      confirm: onConfirm,
      reject: onReject,
      withdraw: onWithdraw,
      delete: onDelete,
      reopen: onReopen,
      dismiss: onDismiss,
    };
    const { kind, targetId } = review;
    inFlight.current = true;
    setPendingAction(review);
    try {
      await handlers[kind](targetId);
      setFeedback(review);
      setReview(null);
      if (kind === "dismiss" || kind === "withdraw" || kind === "requestCancel") {
        updateActivity("requests", kind === "dismiss" ? undefined : targetId);
      } else {
        updateActivity("listings", kind !== "delete" ? decision.matchId : undefined);
      }
    } catch (actionError) {
      refresh?.run();
      setError(getUserFacingErrorMessage(
        actionError,
        "처리 결과를 확인하지 못했어요. 다시 시도하기 전에 내 활동을 새로 불러와 주세요.",
      ));
    } finally {
      inFlight.current = false;
      setPendingAction(null);
    }
  }

  return (
    <div ref={activity} className="space-y-4">
      <ScreenHeader />
      {review ? (
        <ActivityDecision
          decision={decision}
          pending={Boolean(pendingAction)}
          error={error}
          onCancel={() => setReview(null)}
          onConfirm={() => void submitDecision()}
        />
      ) : null}

      {feedback ? (
        <p role="status" className="rounded-2xl bg-foreground px-4 py-3 text-sm text-white">
          {actionResults[feedback.kind]}
        </p>
      ) : flash === "created" || flash === "requested" ? (
        <FlashBanner flash={flash} placement="cta" durationMs={2800} />
      ) : null}
      <section className="surface-card min-w-0 px-5 pt-4 pb-3 sm:px-6">
        <div className="mb-1 flex flex-wrap items-center gap-x-3">
          <h1 className="mr-auto flex min-h-11 items-center text-[23px] font-extrabold tracking-[-.04em]">내 활동</h1>
          {refresh && (
            <button type="button" className="inline-flex min-h-11 items-center gap-1.5 text-[13px] text-muted hover:text-accent disabled:opacity-60"
              aria-label="새로고침" disabled={refresh.busy || Boolean(pendingAction)} onClick={refresh.run}>
              <span>{refresh.busy ? "확인 중…" : refresh.at ? refresh.at + " 기준" : "새로고침"}</span>
              <RefreshCw aria-hidden className={cn("size-4", refresh.busy && "motion-safe:animate-spin")} />
            </button>
          )}
          {(activeTab === "listings" || !showDemoIdentitySwitcher) && (
            <Link href={activeTab === "requests" ? "/attendance#mine" : "/attendance"} prefetch={false}
              className="inline-flex min-h-11 items-center gap-1.5 text-sm font-bold text-accent hover:underline">
              <CalendarCheck2 aria-hidden className="size-[18px] shrink-0" />
              {activeTab === "requests" ? <>출석 기록<span className="sr-only">·정정 요청</span></> : "지난 경기 출석·정산"}
              {showDemoIdentitySwitcher && <span className="shrink-0 text-xs font-medium text-muted">예시</span>}
            </Link>
          )}
        </div>
        <div role="group" aria-label="활동 선택" className="grid grid-cols-2 border-b border-border min-[960px]:max-w-[440px]">
          <ActivityFilterButton
            active={activeTab === "requests"}
            count={myRequests.length}
            label="참가 신청"
            onClick={() => handleTabChange("requests")}
          />
          <ActivityFilterButton
            active={activeTab === "listings"}
            count={hostedMatches.length}
            label="내 모집"
            onClick={() => handleTabChange("listings")}
          />
        </div>
        {showDemoIdentitySwitcher ? (
          <details className="group text-[13px] text-muted">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 font-semibold hover:text-accent">
              <UsersRound aria-hidden="true" className="size-4 shrink-0" />
              <span>데모 사용자 변경 · {getProfileById(state, state.currentProfileId)?.nickname}</span>
              <ChevronDown aria-hidden="true" className="size-4 shrink-0 group-open:rotate-180" />
            </summary>
            <DemoIdentitySwitcher />
          </details>
        ) : null}
      </section>
      {activeTab === "requests" ? (
        <section className="grid min-w-0 items-start gap-4 min-[960px]:grid-cols-2 min-[960px]:gap-5">
          {openRequests.length === 0 &&
          dismissibleClosedRequests.length === 0 ? (
            <EmptyActivity
              icon={Search}
              title="신청한 경기가 없어요"
              hint="가까운 경기의 시간과 남은 자리를 확인해 보세요."
            >
              <Button asChild><Link href="/home">경기 찾기</Link></Button>
            </EmptyActivity>
          ) : (
            openRequests.map((request) => {
              const match = state.matches.find(
                (item) => item.id === request.match_id,
              );

              if (!match) {
                return null;
              }

              return (
                <MyJoinCard
                  key={request.id}
                  state={state}
                  match={match}
                  request={request}
                  highlighted={
                    resolvedHighlight === request.id ||
                    resolvedHighlight === match.id
                  }
                  now={clock}
                  live={!showDemoIdentitySwitcher}
                  onCancelRequest={() => ask({ kind: "requestCancel", targetId: request.id })}
                  onWithdraw={() => ask({ kind: "withdraw", targetId: request.id })}
                  withdrawPending={
                    pendingAction?.targetId === request.id &&
                    pendingAction.kind === "withdraw"
                  }
                />
              );
            })
          )}

          {dismissibleClosedRequests.length > 0 ? (
            <section className="surface-card col-span-full p-4 sm:p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold tracking-[-0.02em] text-foreground">
                  {"\uC885\uB8CC\uB41C \uC694\uCCAD"}
                </h2>
                <span className="rounded-lg bg-surface-strong px-2.5 py-1 text-[13px] font-bold text-muted">
                  {dismissibleClosedRequests.length}
                </span>
              </div>
              <div className="mt-3 grid gap-3 min-[960px]:grid-cols-2">
                {dismissibleClosedRequests.map((request) => {
                  const match = state.matches.find(
                    (item) => item.id === request.match_id,
                  );

                  if (!match) {
                    return null;
                  }

                  return (
                    <ClosedRequestRow
                      key={request.id}
                      match={match}
                      request={request}
                      highlighted={
                        resolvedHighlight === request.id ||
                        resolvedHighlight === match.id
                      }
                      live={!showDemoIdentitySwitcher}
                      dismissPending={
                        pendingAction?.targetId === request.id &&
                        pendingAction.kind === "dismiss"
                      }
                      onDismiss={() => ask({ kind: "dismiss", targetId: request.id })}
                    />
                  );
                })}
              </div>
            </section>
          ) : null}
        </section>
      ) : (
        <section className="grid min-w-0 items-start gap-4 min-[960px]:grid-cols-2 min-[960px]:gap-5">
          {hostedMatches.length === 0 ? (
            <EmptyActivity
              icon={UsersRound}
              title="모집 중인 경기가 없어요"
              hint="경기 일정과 남은 자리를 등록해 보세요."
            >
              <Button asChild><Link href="/create">용병 모집하기</Link></Button>
            </EmptyActivity>
          ) : (
            hostedMatches.map((match) => (
              <HostSpotCard
                key={match.id}
                state={state}
                match={match}
                requests={getInboundRequestsForMatch(state, match.id)}
                highlighted={resolvedHighlight === match.id}
                pendingAction={pendingAction}
                onAccept={(targetId) => ask({ kind: "accept", targetId })}
                onConfirm={(targetId) => ask({ kind: "confirm", targetId })}
                onReject={(targetId) => ask({ kind: "reject", targetId })}
                now={clock}
                live={!showDemoIdentitySwitcher}
                onApprove={(targetId) => ask({ kind: "approveCancel", targetId })}
                onCancelGame={() => ask({ kind: "cancelGame", targetId: match.id })}
                onReopen={() => ask({ kind: "reopen", targetId: match.id })}
                onDelete={() => ask({ kind: "delete", targetId: match.id })}
              />
            ))
          )}
        </section>
      )}
    </div>
  );
}

function SupabaseActivityScreen({
  flash,
  initialTab = "requests",
  highlight,
  refreshKey,
  initialSnapshot,
}: {
  initialSnapshot?: DemoAppState;
  flash?: ActivityFlash;
  initialTab?: ActivityTab;
  highlight?: string;
  refreshKey?: string;
}) {
  const [stateSnapshot, setStateSnapshot] = useState<DemoAppState | null>(initialSnapshot ?? null);
  const [loadError, setLoadError] = useState("");

  const requestSequence = useRef(0);
  const [refreshedAt, setRefreshedAt] = useState("");
  const [refreshing, setRefreshing] = useState(false);

  const loadSnapshot = useCallback(async () => {
    const sequence = ++requestSequence.current;
    setRefreshing(true);
    try {
      const latest = await fetchActivitySnapshot();
      if (sequence !== requestSequence.current) return;
      setStateSnapshot(latest);
      setRefreshedAt(new Date().toLocaleTimeString("ko-KR", { timeZone: "Asia/Seoul", hourCycle: "h23" }));
      setLoadError("");
    } catch (error) {
      if (sequence !== requestSequence.current) return;
      setLoadError(getUserFacingErrorMessage(error, "내 활동을 불러오지 못했어요. 잠시 후 다시 시도해 주세요."));
    } finally {
      if (sequence === requestSequence.current) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadSnapshot(), 0);
    return () => {
      window.clearTimeout(timer);
      requestSequence.current += 1;
    };
  }, [refreshKey, loadSnapshot]);
  useVisibleRefresh(loadSnapshot, !!stateSnapshot?.currentProfileId && !loadError);

  if (!stateSnapshot || loadError) {
    return (
      <ActivityLoadingState
        loadError={loadError}
        onRetry={() => {
          setStateSnapshot(null);
          setLoadError("");
          void loadSnapshot();
        }}
      />
    );
  }

  return (
    <ActivityScreenBody
      key={JSON.stringify([initialTab, highlight])}
      flash={flash}
      initialTab={initialTab}
      highlight={highlight}
      state={stateSnapshot}
      refresh={{ at: refreshedAt, busy: refreshing, run: loadSnapshot }}
      onWithdraw={async (requestId) => {
        unwrapAction(await withdrawParticipationAction(requestId));
        await loadSnapshot();
      }}
      onAccept={async (requestId) => {
        unwrapAction(await acceptParticipationAction(requestId));
        await loadSnapshot();
      }}
      onConfirm={async (requestId) => {
        unwrapAction(await confirmParticipationAction(requestId));
        await loadSnapshot();
      }}
      onReject={async (requestId) => {
        unwrapAction(await rejectParticipationAction(requestId));
        await loadSnapshot();
      }}
      onDismiss={async (requestId) => {
        unwrapAction(await dismissParticipationRequestAction(requestId));
        await loadSnapshot();
      }}
      onReopen={async (matchId) => {
        unwrapAction(await reopenMatchAction(matchId));
        await loadSnapshot();
      }}
      onDelete={async (matchId) => {
        unwrapAction(await cancelMatchAction(matchId));
        await loadSnapshot();
      }}
      onRequestCancel={async (id) => {
        unwrapAction(await requestCancellationAction(id));
        await loadSnapshot();
      }}
      onApproveCancel={async (id) => {
        unwrapAction(await cancelParticipationConfirmationAction(id));
        await loadSnapshot();
      }}
      onCancelGame={async (id) => {
        unwrapAction(await cancelEntireMatchAction(id));
        await loadSnapshot();
      }}
      showDemoIdentitySwitcher={false}
    />
  );
}

function DemoActivityScreen(props: {
  flash?: ActivityFlash;
  initialTab?: ActivityTab;
  highlight?: string;
}) {
  const { state, actions } = useDemoApp();

  return (
    <ActivityScreenBody
      key={JSON.stringify([props.initialTab, props.highlight])}
      {...props}
      state={state}
      onWithdraw={async (requestId) => {
        actions.withdrawParticipation(requestId);
      }}
      onAccept={async (requestId) => {
        actions.acceptParticipation(requestId);
      }}
      onConfirm={async (requestId) => {
        actions.confirmParticipation(requestId);
      }}
      onReject={async (requestId) => {
        actions.rejectParticipation(requestId);
      }}
      onDismiss={async (requestId) => {
        actions.dismissParticipationRequest(requestId);
      }}
      onReopen={async (matchId) => { actions.reopenMatch(matchId); }}
      onDelete={async (matchId) => {
        actions.cancelMatch(matchId);
      }}
      onRequestCancel={async (id) => { actions.requestCancellation(id); }}
      onApproveCancel={async (id) => { actions.cancelParticipationConfirmation(id); }}
      onCancelGame={async (id) => { actions.cancelEntireMatch(id); }}
      showDemoIdentitySwitcher
    />
  );
}

export function ActivityScreen({
  dataSource,
  flash,
  initialTab = "requests",
  highlight,
  stateSnapshot,
  refreshKey,
}: {
  dataSource?: AppDataSource;
  flash?: ActivityFlash;
  initialTab?: ActivityTab;
  highlight?: string;
  stateSnapshot?: DemoAppState;
  refreshKey?: string;
}) {
  const resolvedDataSource =
    dataSource ?? (stateSnapshot ? "supabase" : "demo");

  if (resolvedDataSource === "supabase") {
    return (
      <SupabaseActivityScreen
        initialSnapshot={stateSnapshot}
        flash={flash}
        initialTab={initialTab}
        highlight={highlight}
        refreshKey={refreshKey}
      />
    );
  }

  return (
    <DemoActivityScreen
      flash={flash}
      highlight={highlight}
      initialTab={initialTab}
    />
  );
}


function requestCost(match: Match, request: ParticipationRequest) {
  const fee = request.request_role === "team" ? match.team_fee ?? 0 : match.fee;
  return [request.request_role && roleLabel(request.request_role), fee ? formatFee(fee) : "무료"].filter(Boolean).join(" · ");
}
