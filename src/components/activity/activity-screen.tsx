"use client";

import { unwrapAction } from "@/lib/errors";

import { CalendarDays, MapPin, Search, UsersRound } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { cancelMatchAction } from "@/app/actions/matches";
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
import { ShareMatch } from "@/components/app/share-match";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { AppDataSource } from "@/lib/app-config";
import {
  fetchActivitySnapshot,
  getCachedActivitySnapshot,
} from "@/lib/activity-snapshot-client";
import {
  cn,
  formatAgeBand,
  formatFee,
  formatSkillLevel,
  formatSportType,
  formatStartAt,
  formatTimeRange,
  getMatchEndDate,
} from "@/lib/utils";
import { ContactButton, useContactAccess, useLifecycleClock } from "@/components/activity/contact-access";
import { contactWindow, participationHistory, projectLifecycle } from "@/lib/lifecycle";
import { kstDateId } from "@/lib/kst";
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
  accept: "연락처를 공유했어요. 대화 후 자리를 확정해 주세요.",
  confirm: "참가를 확정하고 남은 자리를 반영했어요.",
  reject: "신청을 거절했어요.",
  withdraw: "참가 신청을 취소했어요.",
  dismiss: "내 활동에서 기록을 삭제했어요.",
  delete: "모집을 마감했어요.",
};

function isOpenRequest(request: ParticipationRequest) {
  return ["pending", "accepted", "confirmed"].includes(request.status);
}

function isDismissibleRequest(request: ParticipationRequest) {
  return ["rejected", "withdrawn", "expired"].includes(request.status);
}

function MatchInfo({ match }: { match: Match }) {
  const endTime = getMatchEndDate(match.start_at, match.duration_minutes);
  const overnight = kstDateId(Date.parse(match.start_at)) !== kstDateId(endTime.getTime());
  const date = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    month: "numeric",
    day: "numeric",
    weekday: "short",
  }).format(new Date(match.start_at));

  return (
    <div className="mt-2 space-y-1.5 text-sm leading-5 text-[#50635d]">
      <div className="flex items-start gap-2">
        <CalendarDays aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <time dateTime={match.start_at} className="font-semibold tabular-nums text-[#092e27]">
          {date} {formatTimeRange(match.start_at, match.duration_minutes)}
          {overnight && " (다음 날 종료)"}
        </time>
      </div>
      {match.address ? (
        <div className="flex items-start gap-2">
          <MapPin aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span className="wrap-anywhere">{match.address}</span>
        </div>
      ) : null}
    </div>
  );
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
      {loadError ? (
        <section className="surface-card rounded-[20px] p-6 text-center">
          <p role="alert" className="mb-4 text-sm font-semibold text-[#823628]">
            {loadError}
          </p>
          <Button type="button" onClick={onRetry}>다시 불러오기</Button>
        </section>
      ) : (
        <section role="status" className="surface-card space-y-3 rounded-[20px] p-5">
          <p className="text-sm font-semibold text-[#50635d]">내 활동을 불러오는 중이에요</p>
          <div className="h-4 w-2/3 rounded-full bg-[#e7ede9] motion-safe:animate-pulse" />
          <div className="h-4 w-1/2 rounded-full bg-[#eff3f1] motion-safe:animate-pulse" />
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
    <p className="mt-2 rounded-xl bg-[#fff5df] px-3 py-2 text-sm leading-5 break-keep text-[#704317]">
      {host && now >= reminder ? "공유 후 30분이 지났어요. 연락 결과를 확인해 주세요. " : null}
      <strong>{formatStartAt(new Date(deadline).toISOString())}</strong>까지 확정되지 않으면 신청이 종료돼요.
    </p>
  );
}

function SafetyLink({ matchId, target }: { matchId: string; target: string }) {
  return (
    <Link href={`/safety?match=${encodeURIComponent(matchId)}&target=${encodeURIComponent(target)}`}
      className="inline-flex min-h-11 items-center text-sm text-[#50635d] underline underline-offset-4">
      신고·차단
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
  const shared = request.status === "accepted" || confirmed;
  const access = useContactAccess(state.currentProfileId, request, match, now, live);
  const contactActions = access.actions;
  const status = confirmed && request.cancellation_requested_at ? "참가 확정 · 취소 요청 중" : confirmed ? "참가 확정" : shared ? "연락처 공유 · 확정 대기" : "모집자 확인 대기";

  return (
    <article
      data-activity-highlight={highlighted || undefined}
      className={cn(
        "surface-card rounded-[20px] p-4 transition",
        highlighted && "ring-2 ring-[#579657]",
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={getParticipationStatusTone(request.status)}>
          {status}
        </Badge>
        <span className="text-sm font-medium text-[#50635d]">
          {formatSportType(match.sport_type ?? "futsal")}
        </span>
        <span className="ml-auto text-sm font-bold text-[#092e27]">
          {match.fee ? formatFee(match.fee) : "무료"}
        </span>
      </div>
      <h2 className="mt-3 text-lg font-bold tracking-tight text-[#092e27] wrap-anywhere">
        {match.title}
      </h2>
      <MatchInfo match={match} />
      <p className="mt-3 border-t border-[#e4ebe8] pt-3 text-sm text-[#50635d] wrap-anywhere">
        모집자 {host?.nickname ?? "미등록"} · {getParticipationSummary(request)}
      </p>
      <ContactDeadline request={request} match={match} now={now} />
      {confirmed && request.cancellation_requested_at ? (
        <p className="mt-2 text-sm text-[#823628]">
          승인 전까지 참가 확정이 유지돼요. 답이 없으면 경기 시작 전에 운영자에게 문의해 주세요.
          {live && <Link className="ml-2 inline-block py-2 underline" href={`/safety?match=${match.id}&target=${request.host_profile_id}`}>운영자 문의</Link>}
        </p>
      ) : null}
      {shared && !contactActions.length ? (
        <p className="mt-2 text-sm leading-6 break-keep text-[#823628]">
          공유된 연락처를 확인할 수 없어요. 내 활동을 다시 불러와 주세요.
        </p>
      ) : request.status === "accepted" ? (
        <p className="mt-2 text-sm font-semibold leading-6 break-keep text-[#225b46]">
          모집자와 연락해 주세요. 모집자가 자리를 확정해야 참가할 수 있어요.
        </p>
      ) : null}

      {request.host_note ? (
        <p className="surface-subcard mt-3 rounded-[1rem] px-3.5 py-3 text-sm leading-6 text-[#42574f] wrap-anywhere">
          {request.host_note}
        </p>
      ) : null}

      {access.error && <p role="alert" className="mt-2 text-sm text-[#823628]">{access.error}</p>}
      {contactActions.length > 0 || canWithdraw ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {contactActions.map((action) => (
            <ContactButton key={action.kind} access={access} action={action}
              className="min-h-12 flex-1 px-2" size="sm" variant="secondary" />
          ))}
          {canWithdraw ? (
            <Button
              className={cn("min-h-11", contactActions.length === 0 && "flex-1")}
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
        <Button type="button" className="mt-3 w-full" variant="secondary"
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
        "surface-subcard rounded-[1rem] px-4 py-3.5 transition",
        highlighted && "ring-2 ring-[#579657]",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={getParticipationStatusTone(request.status)}>
              {getParticipationStatusLabel(request.status)}
            </Badge>
          </div>
          <p className="mt-2 text-sm font-semibold text-[#092e27] wrap-anywhere">
            {match.title}
          </p>
          <p className="mt-1 text-[13px] text-[#50635d]">
            {formatStartAt(match.start_at)} · {formatFee(match.fee)}
          </p>
          {request.host_note ? (
            <p className="mt-2 wrap-anywhere text-[13px] leading-5 text-[#50635d]">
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
    <div className="surface-subcard rounded-[1rem] px-3.5 py-3.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[15px] font-bold text-[#092e27] wrap-anywhere">
            {requesterName} · {getParticipationSummary(request)}
          </p>
          {requesterMeta ? (
            <p className="mt-1 text-[13px] text-[#50635d]">{requesterMeta}</p>
          ) : null}
          {request.message ? (
            <p className="mt-2 wrap-anywhere text-[13px] leading-5 text-[#50635d]">
              {request.message}
            </p>
          ) : null}
        </div>
        <Badge variant="soon" className="shrink-0">확인 대기</Badge>
      </div>

      {live ? <SafetyLink matchId={request.match_id} target={request.requester_profile_id} /> : null}
      {disabled && !pendingAction ? (
        <p className="mt-2 text-sm text-[#823628]">신청 인원보다 남은 자리가 적어요.</p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          className="min-h-12 flex-1 px-2"
          size="sm"
          type="button"
          onClick={onAccept}
          disabled={disabled}
        >
          {pendingAction?.targetId === request.id &&
          pendingAction.kind === "accept"
            ? "\uACF5\uC720 \uC911..."
            : "\uC5F0\uB77D \uACF5\uC720"}
        </Button>
        <Button
          className="min-h-12 flex-1 px-2"
          size="sm"
          type="button"
          variant="secondary"
          onClick={onReject}
          disabled={Boolean(pendingAction)}
        >
          {pendingAction?.targetId === request.id &&
          pendingAction.kind === "reject"
            ? "\uAC70\uC808 \uC911..."
            : "\uAC70\uC808"}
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
    <div className="surface-subcard rounded-[1rem] px-3.5 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[15px] font-bold text-[#092e27] wrap-anywhere">
            {requesterName} · {getParticipationSummary(request)}
          </p>
          {requesterMeta ? (
            <p className="mt-1 text-[13px] text-[#50635d]">{requesterMeta}</p>
          ) : null}
        </div>
        <Badge variant={request.status === "confirmed" ? "success" : "soon"} className="shrink-0">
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
        <p className="mt-2 text-sm text-[#823628]">신청 인원보다 남은 자리가 적어요.</p>
      ) : null}
      {request.status === "accepted" ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            className="min-h-12 flex-1 px-2"
            size="sm"
            type="button"
            onClick={onConfirm}
            disabled={actionDisabled || !canConfirm}
          >
            {confirmPending ? "\uC790\uB9AC \uD655\uC815 \uC911..." : "\uC790\uB9AC \uD655\uC815"}
          </Button>
          <Button
            className="min-h-12 flex-1 px-2"
            size="sm"
            type="button"
            variant="secondary"
            onClick={onReject}
            disabled={actionDisabled}
          >
            {rejectPending ? "\uAC70\uC808 \uC911..." : "\uAC70\uC808"}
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
  const canDelete = acceptedRequests.length === 0 && match.status === "open";
  const isRecruitmentClosed = match.status !== "open";

  return (
    <article
      data-activity-highlight={highlighted || undefined}
      className={cn(
        "surface-card rounded-[20px] p-4 transition",
        highlighted && "ring-2 ring-[#579657]",
      )}
    >
      <div className="flex min-h-11 flex-wrap items-center gap-2">
        <Badge variant={isRecruitmentClosed ? "calm" : match.remaining_slots <= 1 ? "urgent" : "success"}>
          {isRecruitmentClosed ? "모집 마감" : `${match.remaining_slots}자리`}
        </Badge>
        <span className="text-sm font-medium text-[#50635d]">
          {formatSportType(match.sport_type ?? "futsal")}
        </span>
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
      <h2 className="mt-2 text-lg font-bold tracking-tight text-[#092e27] wrap-anywhere">
        {match.title}
      </h2>
      <MatchInfo match={match} />
      {!isRecruitmentClosed && match.remaining_slots > 0 ? (
        <div className="mt-3">
          <ShareMatch matchId={match.id} title={match.title} />
        </div>
      ) : null}

      {requests.length > 0 ? (
        <dl className="mt-4 grid grid-cols-4 divide-x divide-[#dbe4df] border-y border-[#e4ebe8] py-3 text-center">
          {[
            { label: "새 요청", count: pendingRequests.length },
            { label: "연락 공유", count: acceptedRequests.length },
            { label: "확정", count: confirmedRequests.length },
            { label: "종료", count: closedRequests.length },
          ].map(({ label, count }) => (
            <div key={label}>
              <dt className="text-xs font-medium text-[#50635d]">{label}</dt>
              <dd className="mt-1 text-lg font-bold text-[#092e27] tabular-nums">{count}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {pendingRequests.length > 0 || acceptedRequests.length > 0 ? (
        <p className="mt-3 rounded-2xl bg-[#eaf6df] px-3.5 py-3 text-sm leading-5 break-keep text-[#214b39]">
          연락을 나눈 뒤 <strong>자리 확정</strong>을 눌러야 남은 자리가 줄어들어요.
        </p>
      ) : null}

      {pendingRequests.length > 0 ? (
        <div className="mt-3 space-y-2.5">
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
                requesterName={requester?.nickname ?? "참가자"}
                requesterMeta={requesterMeta}
                pendingAction={pendingAction}
                disabled={
                  Boolean(pendingAction) || isRecruitmentClosed ||
                  match.remaining_slots < request.requested_count
                }
                live={live}
                onAccept={() => onAccept(request.id)}
                onReject={() => onReject(request.id)}
              />
            );
          })}
        </div>
      ) : requests.length === 0 ? (
        <div className="surface-subcard mt-3 rounded-[1rem] px-4 py-3 text-sm text-[#50635d]">
          {
            "\uC544\uC9C1 \uB4E4\uC5B4\uC628 \uC694\uCCAD\uC774 \uC5C6\uC2B5\uB2C8\uB2E4."
          }
        </div>
      ) : null}

      {connectedRequests.length > 0 ? (
        <div className="mt-3 space-y-2">
          <p className="text-sm font-bold text-[#092e27]">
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
                requesterName={requester?.nickname ?? "참가자"}
                requesterMeta={requesterMeta}
                pendingAction={pendingAction}
                canConfirm={!isRecruitmentClosed && match.remaining_slots >= request.requested_count}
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
            <div className="border-t border-[#e4ebe8] py-2 wrap-anywhere" key={row.id}>
              {getProfileById(state, row.requester_profile_id)?.nickname ?? "신청자"} · {getParticipationStatusLabel(row.status)}
              {row.host_note && <p className="mt-1 text-[#50635d]">{row.host_note}</p>}
              {live && <SafetyLink matchId={match.id} target={row.requester_profile_id} />}
            </div>
          ))}
        </details>
      )}
      <Button type="button" variant="ghost" className="mt-3 w-full text-sm text-[#923415]"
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
  onRequestCancel,
  onApproveCancel,
  onCancelGame,
  showDemoIdentitySwitcher,
}: {
  flash?: ActivityFlash;
  initialTab?: ActivityTab;
  highlight?: string;
  state: DemoAppState;
  onWithdraw: (requestId: string) => Promise<void>;
  onAccept: (requestId: string) => Promise<void>;
  onConfirm: (requestId: string) => Promise<void>;
  onReject: (requestId: string) => Promise<void>;
  onDismiss: (requestId: string) => Promise<void>;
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
    setActiveTab(initialTab);
    setHighlight(highlight);
  }, [initialTab, highlight]);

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

      {showDemoIdentitySwitcher ? (
        <details className="text-sm text-[#50635d]">
          <summary className="cursor-pointer py-3 font-semibold">
            데모 사용자 변경 · {getProfileById(state, state.currentProfileId)?.nickname}
          </summary>
          <DemoIdentitySwitcher />
        </details>
      ) : null}

      <div className="space-y-3">
        {feedback ? (
          <p role="status" className="rounded-2xl bg-[#092e27] px-4 py-3 text-sm text-white">
            {actionResults[feedback.kind]}
          </p>
        ) : flash === "created" || flash === "requested" ? (
          <FlashBanner flash={flash} placement="cta" durationMs={2800} />
        ) : null}
        <div role="group" aria-label="활동 선택" className="grid grid-cols-2 gap-2">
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
      </div>

      {activeTab === "requests" ? (
        <section className="space-y-3">
          {openRequests.length === 0 &&
          dismissibleClosedRequests.length === 0 ? (
            <EmptyActivity
              icon={Search}
              title="신청한 경기가 없어요"
              hint="뛰고 싶은 경기를 찾아 참가를 신청해 보세요."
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
            <section className="surface-card rounded-[20px] p-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold tracking-[-0.02em] text-[#092e27]">
                  {"\uC885\uB8CC\uB41C \uC694\uCCAD"}
                </h2>
                <span className="surface-chip rounded-full px-2.5 py-1 text-[11px] font-bold">
                  {dismissibleClosedRequests.length}
                </span>
              </div>
              <div className="mt-3 space-y-2">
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
        <section className="space-y-3">
          {!showDemoIdentitySwitcher && (
            <Button asChild className="w-full" variant="secondary"><Link href="/attendance">출석·정산</Link></Button>
          )}
          {hostedMatches.length === 0 ? (
            <EmptyActivity
              icon={UsersRound}
              title="모집 중인 경기가 없어요"
              hint="경기 시간과 장소를 올리고 함께 뛸 선수를 찾아보세요."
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

  function loadSnapshot({ force = false }: { force?: boolean } = {}) {
    const sequence = ++requestSequence.current;
    // Read the browser cache after hydration, then verify cached data remotely.
    const cached = !force && getCachedActivitySnapshot();
    return fetchActivitySnapshot({ force })
      .then(async (first) => {
        if (sequence !== requestSequence.current) return;
        setStateSnapshot(first);
        setLoadError("");
        if (cached) {
          const latest = await fetchActivitySnapshot({ force: true });
          if (sequence === requestSequence.current) setStateSnapshot(latest);
        }
      })
      .catch((error) => {
        if (sequence !== requestSequence.current) return;
        setLoadError(
          getUserFacingErrorMessage(error, "내 활동을 불러오지 못했어요. 잠시 후 다시 시도해 주세요."),
        );
      });
  }

  useEffect(() => {
    void loadSnapshot();
    // Returning from a call or KakaoTalk can change the final decision.
    function refreshOnReturn() {
      if (document.visibilityState === "visible") void loadSnapshot({ force: true });
    }
    document.addEventListener("visibilitychange", refreshOnReturn);
    return () => {
      document.removeEventListener("visibilitychange", refreshOnReturn);
      requestSequence.current += 1;
    };
  }, [refreshKey]);

  if (!stateSnapshot || loadError) {
    return (
      <ActivityLoadingState
        loadError={loadError}
        onRetry={() => {
          setStateSnapshot(null);
          setLoadError("");
          void loadSnapshot({ force: true });
        }}
      />
    );
  }

  return (
    <ActivityScreenBody
      flash={flash}
      initialTab={initialTab}
      highlight={highlight}
      state={stateSnapshot}
      onWithdraw={async (requestId) => {
        unwrapAction(await withdrawParticipationAction(requestId));
        await loadSnapshot({ force: true });
      }}
      onAccept={async (requestId) => {
        unwrapAction(await acceptParticipationAction(requestId));
        await loadSnapshot({ force: true });
      }}
      onConfirm={async (requestId) => {
        unwrapAction(await confirmParticipationAction(requestId));
        await loadSnapshot({ force: true });
      }}
      onReject={async (requestId) => {
        unwrapAction(await rejectParticipationAction(requestId));
        await loadSnapshot({ force: true });
      }}
      onDismiss={async (requestId) => {
        unwrapAction(await dismissParticipationRequestAction(requestId));
        await loadSnapshot({ force: true });
      }}
      onDelete={async (matchId) => {
        unwrapAction(await cancelMatchAction(matchId));
        await loadSnapshot({ force: true });
      }}
      onRequestCancel={async (id) => {
        unwrapAction(await requestCancellationAction(id));
        await loadSnapshot({ force: true });
      }}
      onApproveCancel={async (id) => {
        unwrapAction(await cancelParticipationConfirmationAction(id));
        await loadSnapshot({ force: true });
      }}
      onCancelGame={async (id) => {
        unwrapAction(await cancelEntireMatchAction(id));
        await loadSnapshot({ force: true });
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
