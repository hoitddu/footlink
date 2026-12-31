"use client";

import { CalendarDays, MapPin, Search, UsersRound } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";

import { cancelMatchAction } from "@/app/actions/matches";
import {
  acceptParticipationAction,
  confirmParticipationAction,
  dismissParticipationRequestAction,
  rejectParticipationAction,
  withdrawParticipationAction,
} from "@/app/actions/requests";
import { ActivityFilterButton, EmptyActivity } from "@/components/activity/activity-controls";
import { DemoIdentitySwitcher } from "@/components/app/demo-identity-switcher";
import { FlashBanner } from "@/components/app/flash-banner";
import { ScreenHeader } from "@/components/app/screen-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { AppDataSource } from "@/lib/app-config";
import {
  fetchActivitySnapshot,
  getCachedActivitySnapshot,
  primeActivitySnapshot,
} from "@/lib/activity-snapshot-client";
import {
  cn,
  formatAgeBand,
  formatFee,
  formatSkillLevel,
  formatSportType,
  formatStartAt,
  formatTimeRange,
} from "@/lib/utils";
import { useDemoApp } from "@/lib/demo-state/provider";
import {
  getHostedMatches,
  getInboundRequestsForMatch,
  getParticipationContactActions,
  getMyParticipationRequests,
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
type PendingActivityAction = {
  targetId: string;
  kind: "withdraw" | "accept" | "confirm" | "reject" | "delete" | "dismiss";
} | null;

function isOpenRequest(request: ParticipationRequest) {
  return ["pending", "accepted", "confirmed"].includes(request.status);
}

function isDismissibleRequest(request: ParticipationRequest) {
  return ["rejected", "withdrawn", "expired"].includes(request.status);
}

function MatchInfo({ match }: { match: Match }) {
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
  flash,
  loadError,
  onRetry,
}: {
  flash?: ActivityFlash;
  loadError: string;
  onRetry: () => void;
}) {
  return (
    <div className="space-y-4">
      <ScreenHeader />
      <FlashBanner flash={flash} placement="cta" durationMs={2800} />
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

function MyJoinCard({
  state,
  match,
  request,
  highlighted,
  onWithdraw,
  withdrawPending,
}: {
  state: DemoAppState;
  match: Match;
  request: ParticipationRequest;
  highlighted: boolean;
  onWithdraw: () => void;
  withdrawPending: boolean;
}) {
  const host = getProfileById(state, request.host_profile_id);
  const contactActions = getParticipationContactActions(state, request);
  const canWithdraw = request.status === "pending";

  return (
    <article
      className={cn(
        "surface-card rounded-[20px] p-4 transition",
        highlighted && "ring-2 ring-[#579657]",
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={getParticipationStatusTone(request.status)}>
          {getParticipationStatusLabel(request.status)}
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
      {request.status === "accepted" ? (
        <p className="mt-2 text-sm font-semibold leading-6 break-keep text-[#225b46]">
          모집자와 연락해 주세요. 모집자가 자리를 확정하면 알려드려요.
        </p>
      ) : null}

      {request.host_note ? (
        <p className="surface-subcard mt-3 rounded-[1rem] px-3.5 py-3 text-sm leading-6 text-[#42574f] wrap-anywhere">
          {request.host_note}
        </p>
      ) : null}

      {contactActions.length > 0 || canWithdraw ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {contactActions.map((action) => (
            <Button
              key={action.kind}
              asChild
              className="min-h-11 flex-1 px-2"
              size="sm"
              variant="secondary"
            >
              <a
                href={action.href}
                rel={action.href.startsWith("http") ? "noreferrer" : undefined}
                target={action.href.startsWith("http") ? "_blank" : undefined}
              >
                {action.label}
              </a>
            </Button>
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
    </article>
  );
}

function ClosedRequestRow({
  match,
  request,
  highlighted,
  dismissPending,
  onDismiss,
}: {
  match: Match;
  request: ParticipationRequest;
  highlighted: boolean;
  dismissPending: boolean;
  onDismiss: () => void;
}) {
  return (
    <article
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
}: {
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
        <Badge variant="soon" className="shrink-0">요청</Badge>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          className="min-h-11 flex-1 px-2"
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
          className="min-h-11 flex-1 px-2"
          size="sm"
          type="button"
          variant="secondary"
          onClick={onReject}
          disabled={disabled}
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
  onConfirm,
  onReject,
}: {
  request: ParticipationRequest;
  requesterName: string;
  requesterMeta: string | null;
  pendingAction: PendingActivityAction;
  onConfirm: () => void;
  onReject: () => void;
}) {
  const statusLabel =
    request.status === "confirmed"
      ? "\uD655\uC815\uB428"
      : "\uC5F0\uB77D \uACF5\uC720\uB428";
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

      {request.status === "accepted" ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            className="min-h-11 flex-1 px-2"
            size="sm"
            type="button"
            onClick={onConfirm}
            disabled={actionDisabled}
          >
            {confirmPending ? "\uC790\uB9AC \uD655\uC815 \uC911..." : "\uC790\uB9AC \uD655\uC815"}
          </Button>
          <Button
            className="min-h-11 flex-1 px-2"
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
}: {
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
  const canDelete = connectedRequests.length === 0 && match.status === "open";
  const isRecruitmentClosed = match.status !== "open";

  return (
    <article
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
                requesterName={requester?.nickname ?? "\uCC38\uC5EC\uC790"}
                requesterMeta={requesterMeta}
                pendingAction={pendingAction}
                disabled={
                  Boolean(pendingAction) ||
                  match.remaining_slots < request.requested_count
                }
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
                requesterName={requester?.nickname ?? "\uCC38\uC5EC\uC790"}
                requesterMeta={requesterMeta}
                pendingAction={pendingAction}
                onConfirm={() => onConfirm(request.id)}
                onReject={() => onReject(request.id)}
              />
            );
          })}
        </div>
      ) : null}
    </article>
  );
}

function ActivityScreenBody({
  flash,
  initialTab = "requests",
  highlight,
  state,
  onWithdraw,
  onAccept,
  onConfirm,
  onReject,
  onDismiss,
  onDelete,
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
  showDemoIdentitySwitcher: boolean;
}) {
  const searchParams = useSearchParams();
  const [activeTab, setActiveTab] = useState<ActivityTab>(initialTab);
  const [error, setError] = useState("");
  const [pendingAction, setPendingAction] =
    useState<PendingActivityAction>(null);
  const [localFlash, setLocalFlash] = useState<ActivityFlash | undefined>(
    undefined,
  );
  const [localFlashAt, setLocalFlashAt] = useState<string | undefined>(
    undefined,
  );
  const [localHighlight, setLocalHighlight] = useState<string | undefined>(
    highlight,
  );
  const flashParam = searchParams.get("flash");
  const flashAt = searchParams.get("flashAt");
  const resolvedFlash =
    localFlash ??
    ((flashParam &&
    [
      "created",
      "requested",
      "accepted",
      "confirmed",
      "rejected",
      "withdrawn",
      "cleared",
      "deleted",
    ].includes(flashParam)
      ? flashParam
      : flash) as ActivityFlash | undefined);
  const resolvedHighlight = localHighlight ?? highlight;

  const myRequests = useMemo(() => getMyParticipationRequests(state), [state]);
  const hostedMatches = useMemo(() => getHostedMatches(state), [state]);
  const openRequests = useMemo(
    () => myRequests.filter(isOpenRequest),
    [myRequests],
  );
  const closedRequests = useMemo(
    () => myRequests.filter((request) => !isOpenRequest(request)),
    [myRequests],
  );
  const dismissibleClosedRequests = useMemo(
    () => closedRequests.filter(isDismissibleRequest),
    [closedRequests],
  );

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  function replaceActivityQuery(next: Record<string, string | undefined>) {
    const params = new URLSearchParams();

    Object.entries(next).forEach(([key, value]) => {
      if (!value) {
        return;
      }

      params.set(key, value);
    });

    const query = params.toString();

    if (typeof window !== "undefined") {
      window.history.replaceState(
        null,
        "",
        query ? `/activity?${query}` : "/activity",
      );
    }

    setLocalFlash(next.flash as ActivityFlash | undefined);
    setLocalFlashAt(String(Date.now()));
    setLocalHighlight(next.highlight);
  }

  function handleTabChange(nextTab: ActivityTab) {
    setActiveTab(nextTab);

    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", `/activity?tab=${nextTab}`);
    }
  }

  async function handleWithdraw(requestId: string) {
    setError("");
    setPendingAction({ targetId: requestId, kind: "withdraw" });

    try {
      await onWithdraw(requestId);
      setActiveTab("requests");
      replaceActivityQuery({
        tab: "requests",
        highlight: requestId,
        flash: "withdrawn",
      });
    } catch (withdrawError) {
      setError(
        getUserFacingErrorMessage(
          withdrawError,
          "\uC694\uCCAD\uC744 \uCDE8\uC18C\uD558\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4.",
        ),
      );
    } finally {
      setPendingAction(null);
    }
  }

  async function handleAccept(requestId: string, matchId: string) {
    setError("");
    setPendingAction({ targetId: requestId, kind: "accept" });

    try {
      await onAccept(requestId);
      setActiveTab("listings");
      replaceActivityQuery({
        tab: "listings",
        highlight: matchId,
        flash: "accepted",
      });
    } catch (acceptError) {
      setError(
        getUserFacingErrorMessage(
          acceptError,
          "\uCC38\uC5EC \uC694\uCCAD\uC744 \uC218\uB77D\uD558\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4.",
        ),
      );
    } finally {
      setPendingAction(null);
    }
  }

  async function handleConfirm(requestId: string, matchId: string) {
    setError("");
    setPendingAction({ targetId: requestId, kind: "confirm" });

    try {
      await onConfirm(requestId);
      setActiveTab("listings");
      replaceActivityQuery({
        tab: "listings",
        highlight: matchId,
        flash: "confirmed",
      });
    } catch (confirmError) {
      setError(
        getUserFacingErrorMessage(
          confirmError,
          "\uCD5C\uC885 \uD655\uC815\uC744 \uCC98\uB9AC\uD558\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4.",
        ),
      );
    } finally {
      setPendingAction(null);
    }
  }

  async function handleReject(requestId: string, matchId: string) {
    setError("");
    setPendingAction({ targetId: requestId, kind: "reject" });

    try {
      await onReject(requestId);
      setActiveTab("listings");
      replaceActivityQuery({
        tab: "listings",
        highlight: matchId,
        flash: "rejected",
      });
    } catch (rejectError) {
      setError(
        getUserFacingErrorMessage(
          rejectError,
          "\uCC38\uC5EC \uC694\uCCAD\uC744 \uAC70\uC808\uD558\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4.",
        ),
      );
    } finally {
      setPendingAction(null);
    }
  }

  async function handleDelete(matchId: string) {
    if (
      !window.confirm(
        "\uC774 \uBAA8\uC9D1\uC744 \uB9C8\uAC10\uD560\uAE4C\uC694? \uB300\uAE30 \uC911\uC778 \uC694\uCCAD\uB3C4 \uD568\uAED8 \uC885\uB8CC\uB429\uB2C8\uB2E4.",
      )
    ) {
      return;
    }

    setError("");
    setPendingAction({ targetId: matchId, kind: "delete" });

    try {
      await onDelete(matchId);
      setActiveTab("listings");
      replaceActivityQuery({
        tab: "listings",
        flash: "deleted",
      });
    } catch (deleteError) {
      setError(
        getUserFacingErrorMessage(
          deleteError,
          "\uBAA8\uC9D1\uC744 \uB9C8\uAC10\uD558\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4.",
        ),
      );
    } finally {
      setPendingAction(null);
    }
  }

  async function handleDismiss(requestId: string) {
    setError("");
    setPendingAction({ targetId: requestId, kind: "dismiss" });

    try {
      await onDismiss(requestId);
      setActiveTab("requests");
      replaceActivityQuery({
        tab: "requests",
        flash: "cleared",
      });
    } catch (dismissError) {
      setError(
        getUserFacingErrorMessage(
          dismissError,
          "\uCC38\uC5EC \uC694\uCCAD \uAE30\uB85D\uC744 \uC0AD\uC81C\uD558\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4.",
        ),
      );
    } finally {
      setPendingAction(null);
    }
  }

  return (
    <div className="space-y-4">
      <ScreenHeader />

      {error ? (
        <p role="alert" className="rounded-2xl bg-[#fbe9df] px-4 py-3 text-sm font-semibold text-[#823628]">
          {error}
        </p>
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
        <FlashBanner
          key={localFlashAt ?? flashAt ?? resolvedFlash ?? "activity-flash"}
          flash={resolvedFlash}
          placement="cta"
          durationMs={2800}
        />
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
                  onWithdraw={() => handleWithdraw(request.id)}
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
                      dismissPending={
                        pendingAction?.targetId === request.id &&
                        pendingAction.kind === "dismiss"
                      }
                      onDismiss={() => handleDismiss(request.id)}
                    />
                  );
                })}
              </div>
            </section>
          ) : null}
        </section>
      ) : (
        <section className="space-y-3">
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
                onAccept={(requestId) => handleAccept(requestId, match.id)}
                onConfirm={(requestId) => handleConfirm(requestId, match.id)}
                onReject={(requestId) => handleReject(requestId, match.id)}
                onDelete={() => handleDelete(match.id)}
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
}: {
  flash?: ActivityFlash;
  initialTab?: ActivityTab;
  highlight?: string;
  refreshKey?: string;
}) {
  const [stateSnapshot, setStateSnapshot] = useState<DemoAppState | null>(null);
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
    return () => {
      requestSequence.current += 1;
    };
  }, [refreshKey]);

  if (!stateSnapshot || loadError) {
    return (
      <ActivityLoadingState
        flash={flash}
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
        await withdrawParticipationAction(requestId);
        await loadSnapshot({ force: true });
      }}
      onAccept={async (requestId) => {
        await acceptParticipationAction(requestId);
        await loadSnapshot({ force: true });
      }}
      onConfirm={async (requestId) => {
        await confirmParticipationAction(requestId);
        await loadSnapshot({ force: true });
      }}
      onReject={async (requestId) => {
        await rejectParticipationAction(requestId);
        await loadSnapshot({ force: true });
      }}
      onDismiss={async (requestId) => {
        await dismissParticipationRequestAction(requestId);
        await loadSnapshot({ force: true });
      }}
      onDelete={async (matchId) => {
        await cancelMatchAction(matchId);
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

  if (stateSnapshot) {
    primeActivitySnapshot(stateSnapshot);

    return (
      <ActivityScreenBody
        flash={flash}
        initialTab={initialTab}
        highlight={highlight}
        state={stateSnapshot}
        onWithdraw={async (requestId) => {
          await withdrawParticipationAction(requestId);
        }}
        onAccept={async (requestId) => {
          await acceptParticipationAction(requestId);
        }}
        onConfirm={async (requestId) => {
          await confirmParticipationAction(requestId);
        }}
        onReject={async (requestId) => {
          await rejectParticipationAction(requestId);
        }}
        onDismiss={async (requestId) => {
          await dismissParticipationRequestAction(requestId);
        }}
        onDelete={async (matchId) => {
          await cancelMatchAction(matchId);
        }}
        showDemoIdentitySwitcher={false}
      />
    );
  }

  if (resolvedDataSource === "supabase") {
    return (
      <SupabaseActivityScreen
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
