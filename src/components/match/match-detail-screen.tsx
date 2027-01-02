"use client";

import { signalLaunch } from "@/lib/launch-events";
import { unwrapAction } from "@/lib/errors";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useVisibleRefresh } from "@/components/app/use-visible-refresh";
import Link from "next/link";
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, Check, Map as MapIcon, MapPin, MessageCircleMore, Phone, UserRound } from "lucide-react";

import { captureMatchInvite, clearPendingInvite, startMatchInvite, takeReviewIntent } from "@/lib/invite-session";
import { inviteFailures } from "@/lib/group-entry";
import { getActionAccess, type ActionAccess } from "@/app/actions/open-signup";
import { EnrollmentGate } from "@/components/profile/enrollment-gate";
import { feedQuery } from "@/components/feed/feed-query";
import { FavoriteVenue } from "@/components/maps/favorite-venue";
import { NaverDirections } from "@/components/maps/naver-directions";
import { PitchArt } from "@/components/match/pitch-art";
import styles from "@/components/match/match-layout.module.css";
import { VenueIdentity } from "@/components/match/venue-identity";
import { VenueTerms } from "@/components/match/venue-terms";
import { countDiscovery, trackBeta } from "@/lib/beta-events";
import { submitParticipationAction } from "@/app/actions/requests";
import { ScreenHeader } from "@/components/app/screen-header";
import { TrustSummary } from "@/components/match/trust-summary";
import { HostGameLink } from "@/components/app/host-game-link";
import { ShareMatch } from "@/components/app/share-match";
import { MatchReviewSheet } from "@/components/match/match-review-sheet";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  getContactBadgeLabel,
  getContactDescription,
} from "@/lib/contact";
import { parseFeedContext } from "@/lib/context";
import { assignedRoles, hasVacancy, hasRoleSpace, roleSummary, roleLabel, vacancyLabel } from "@/lib/recruitment";
import { getMatchPositionLabel, getSkillLevelLabel } from "@/lib/constants";
import { useDemoApp } from "@/lib/demo-state/provider";
import {
  getActiveParticipationForMatch,
  getCurrentProfile,
  getMatchMetaForState,
} from "@/lib/demo-state/selectors";
import { ContactButton, useContactAccess, useLifecycleClock } from "@/components/activity/contact-access";
import { getUserFacingErrorMessage } from "@/lib/errors";
import { getMatchFormatLabel } from "@/lib/match-format";
import { isMappableCoordinate } from "@/lib/naver-map-links";
import { isProfileComplete } from "@/lib/profiles";
import {
  formatDurationMinutes,
  formatDistanceValue,
  formatFee,
  formatSportType,
  formatRelativeStart,
  cn,
  formatTimeRange,
} from "@/lib/utils";
import type { DemoAppState, Profile, RequestRole } from "@/lib/types";

const NaverMap = dynamic(() => import("@/components/maps/naver-map").then(module => module.NaverMap), {
  loading: () => <p role="status" className="py-6 text-center text-sm text-muted">경기장 지도를 불러오고 있어요.</p>,
});

const ProfileCompletionSheet = dynamic(
  () =>
    import("@/components/profile/profile-completion-sheet").then(
      (module) => module.ProfileCompletionSheet,
    ),
  { loading: () => null, ssr: false },
);

function mergePersonalizedState(
  state: DemoAppState,
  currentProfile: Profile | null,
  myRequest: DemoAppState["participationRequests"][number] | null,
) {
  if (!currentProfile) {
    return state;
  }

  const profiles = [
    currentProfile,
    ...state.profiles.filter((profile) => profile.id !== currentProfile.id),
  ];
  const participationRequests = myRequest
    ? [
        myRequest,
        ...state.participationRequests.filter(
          (request) => request.id !== myRequest.id,
        ),
      ]
    : state.participationRequests;

  return {
    ...state,
    currentProfileId: currentProfile.id,
    profiles,
    participationRequests,
  };
}

const matchDay = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  month: "long",
  day: "numeric",
  weekday: "short",
});

function MissingMatch({ href }: { href: string }) {
  return (
    <div className="space-y-4">
      <ScreenHeader href={href} />
      <section className="surface-card rounded-[20px] p-5">
        <h2 className="text-lg font-bold text-[#101828]">경기를 찾을 수 없어요.</h2>
        <p className="mt-1 text-sm text-[#556277]">모집이 끝났거나 삭제된 경기일 수 있어요.</p>
        <Button asChild className="mt-4 w-full">
          <Link href={href}>다른 공석 보기</Link>
        </Button>
      </section>
    </div>
  );
}

function MatchDetailBody({
  matchId,
  searchParams,
  referenceNow,
  initialState,
  onSubmitParticipation,
  profileCompletionEnabled = false,
  demoReady = true,
  hydratePersonalState = false,
}: {
  matchId: string;
  searchParams: Record<string, string | undefined>;
  referenceNow: number;
  initialState: DemoAppState;
  onSubmitParticipation: (role: RequestRole | null) => Promise<string>;
  profileCompletionEnabled?: boolean;
  demoReady?: boolean;
  hydratePersonalState?: boolean;
}) {
  const router = useRouter();
  const [snapshot, setState] = useState(initialState);
  const [source, setSource] = useState(initialState);
  // A route refresh keeps component state. Replace only the stale server snapshot.
  if (profileCompletionEnabled && source !== initialState) {
    setSource(initialState);
    setState(initialState);
  }
  const [personalizationReady, setPersonalizationReady] =
    useState(!hydratePersonalState);
  const [profileSheetOpen, setProfileSheetOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [entryAccess, setEntryAccess] = useState<ActionAccess | null>(null);
  const [checking, setChecking] = useState(false);
  const invitation = useRef<ReturnType<typeof captureMatchInvite>>(null);
  const hasProfile = !!initialState.currentProfileId;
  useLayoutEffect(() => {
    if (!profileCompletionEnabled) return;
    let timer: number | undefined;
    function capture() {
      window.clearTimeout(timer);
      const next = captureMatchInvite(matchId, !hasProfile);
      invitation.current = next;
      if (next && next !== "invalid") {
        timer = window.setTimeout(() => {
          invitation.current = "invalid";
          clearPendingInvite();
        }, Math.max(0, next.until - Date.now()));
      }
    }
    capture();
    window.addEventListener("hashchange", capture);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("hashchange", capture);
    };
  }, [profileCompletionEnabled, matchId, hasProfile]);
  useEffect(() => { if (profileCompletionEnabled) {
    void trackBeta("detail_open", matchId);
    countDiscovery(new URLSearchParams(window.location.search).get("via")==="share" ? "shared" : "detail");
  } }, [profileCompletionEnabled, matchId]);
  async function checkEnrollment() {
    if (!profileCompletionEnabled) return reviewJoin();
    if (checking) return;
    setChecking(true);
    try {
      const access = await getActionAccess("/match/" + matchId);
      const { status } = access;
      // Membership is checked before the bearer. Existing players never
      // consume an invitation, even when the link is full or has expired.
      if (status.enrolled && !status.suspended) {
        clearPendingInvite();
        invitation.current = null;
        reviewJoin();
        return;
      }
      const invite = invitation.current;
      if (invite && !status.suspended && !status.operator && !status.recovery && !status.renew) {
        try {
          if (invite === "invalid" || !startMatchInvite(invite)) setError(inviteFailures.invalid);
        } catch {
          setError(inviteFailures.storage);
        }
        return;
      }
      if (access.signup !== "open") countDiscovery("blocked");
      setEntryAccess(access);
    } catch {
      setError("회원 상태를 확인하지 못했어요. 다시 시도해 주세요.");
    } finally {
      setChecking(false);
    }
  }
  const [reviewOpen, setReviewOpen] = useState(false);
  const joinLock = useRef(false);
  const { state, clock, setClock } = useLifecycleClock(snapshot, referenceNow);
  const [successSheetOpen, setSuccessSheetOpen] = useState(false);
  const [successRequestId, setSuccessRequestId] = useState<string | null>(null);
  const [joinSubmitPending, setJoinSubmitPending] = useState(false);
  const [error, setError] = useState("");
  const actionsRef = useRef<HTMLDivElement>(null);
  const dialogOpen = !!entryAccess || profileSheetOpen || reviewOpen || successSheetOpen;
  const wasDialogOpen = useRef(false);
  useEffect(() => {
    // Enrollment, profile, review and confirmation can replace one another.
    // Return to the current action only after the last dialog has closed.
    const closing = wasDialogOpen.current && !dialogOpen;
    wasDialogOpen.current = dialogOpen;
    if (!closing) return;
    // Wait for the outgoing focus trap to release the document before restoring focus.
    const timer = window.setTimeout(() => {
      if (!document.querySelector('[role="dialog"][data-state="open"]')) {
        actionsRef.current?.querySelector<HTMLElement>("a[href], button:not(:disabled)")?.focus();
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [dialogOpen]);

  const match = useMemo(
    () => getMatchMetaForState(state, matchId, clock),
    [matchId, clock, state],
  );
  const backContext = parseFeedContext(searchParams);
  const backHref = `/home?${feedQuery(backContext, searchParams.view === "map", searchParams.venue)}`;
  const resolvedProfile = getCurrentProfile(state) ?? null;
  const activeRequest = match
    ? getActiveParticipationForMatch(state, match.id, resolvedProfile?.id ?? "")
    : undefined;
  useVisibleRefresh(router.refresh,
    profileCompletionEnabled && !dialogOpen && !joinSubmitPending && !!activeRequest, 60_000);
  const connected = activeRequest?.status === "confirmed";
  const access = useContactAccess(resolvedProfile?.id, activeRequest, match, clock, profileCompletionEnabled);
  const contactActions = access.actions;
  const contactDescription = contactActions.length
    ? "참여가 확정됐어요. 경기 전 모집자에게 연락하세요."
    : connected
      ? "모집자의 연락처를 확인할 수 없어요. 내 활동에서 진행 상태를 확인해 주세요."
      : getContactDescription(match?.contact_type ?? "request_only");

  useEffect(() => {
    if (!hydratePersonalState) {
      return;
    }

    let cancelled = false;

    void import("@/lib/supabase/browser")
      .then(({ getBrowserMatchPersonalization }) =>
        getBrowserMatchPersonalization(matchId),
      )
      .then(({ currentProfile, myRequest }) => {
        if (!cancelled) {
          setState((currentState) =>
            mergePersonalizedState(currentState, currentProfile, myRequest),
          );
          setPersonalizationReady(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError("내 참여 정보를 불러오지 못했어요. 새로고침 후 다시 확인해 주세요.");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [hydratePersonalState, matchId]);

  function reviewJoin() {
    if (!match || !personalizationReady || joinLock.current || activeRequest) return;
    const now = Date.now();
    setClock(now);
    setError("");
    if (match.on_hold || match.status !== "open" || !hasVacancy(match) || Date.parse(match.start_at) <= now) {
      setError("모집이 끝난 경기예요. 다른 경기를 확인해 주세요.");
      return;
    }
    if (profileCompletionEnabled) countDiscovery("start");
    if (profileCompletionEnabled && !isProfileComplete(resolvedProfile)) {
      setProfileSheetOpen(true);
      return;
    }
    setReviewOpen(true);
  }

  const resumeReview = useEffectEvent(() => {
    if (takeReviewIntent(matchId) && match && match.creator_profile_id !== resolvedProfile?.id && !activeRequest) {
      void checkEnrollment();
    }
  });
  useEffect(() => {
    if (!profileCompletionEnabled || !personalizationReady) return;
    // Run after hydration, once the personalized state for this route is committed.
    const tick = window.setTimeout(() => resumeReview(), 0);
    return () => window.clearTimeout(tick);
  }, [profileCompletionEnabled, personalizationReady, matchId]);

  async function submitJoin(requestRole: RequestRole | null) {
    if (!match || !reviewOpen || joinLock.current || activeRequest || !resolvedProfile) return;
    const now = Date.now();
    setClock(now);
    if (match.on_hold || match.status !== "open" || !hasVacancy(match) || Date.parse(match.start_at) <= now) {
      setReviewOpen(false);
      setError("모집이 끝난 경기예요. 다른 경기를 확인해 주세요.");
      return;
    }

    if (!hasRoleSpace(match, requestRole)) {
      setError("선택한 자리가 마감됐어요. 다른 자리를 확인해 주세요.");
      setReviewOpen(false);
      return;
    }
    joinLock.current = true;
    setError("");
    setJoinSubmitPending(true);

    try {
      const requestId = await onSubmitParticipation(requestRole);
      const createdAt = new Date().toISOString();
      setState((currentState) => ({
        ...currentState,
        participationRequests: [
          {
            id: requestId,
            match_id: match.id,
            requester_profile_id: resolvedProfile.id,
            host_profile_id: match.creator_profile_id,
            entry_channel: match.contact_type,
            requested_count: 1,
            request_role: requestRole,
            message: "",
            status: "pending",
            single_step: true,
            created_at: createdAt,
          },
          ...currentState.participationRequests,
        ],
      }));
      setSuccessRequestId(requestId);
      setSuccessSheetOpen(true);
    } catch (submitError) {
      signalLaunch("request_error");
      setError(
        getUserFacingErrorMessage(
          submitError,
          "참여 요청을 처리하지 못했습니다.",
        ),
      );
    } finally {
      joinLock.current = false;
      setReviewOpen(false);
      setJoinSubmitPending(false);
    }
  }

  if (!match) return <MissingMatch href={backHref} />;

  const isHost = resolvedProfile?.id === match.creator_profile_id;
  const mappable = isMappableCoordinate(match.lat, match.lng);
  const venue = { name: match.title, address: match.address, lat: match.lat, lng: match.lng };
  const startTime = Date.parse(match.start_at);
  const unsupported = match.listing_type !== "mercenary" || match.mode !== "solo";
  const hasStarted = startTime <= clock;
  const isClosed = unsupported || match.on_hold || match.status !== "open" || !hasVacancy(match) || hasStarted;
  const spotLabel = match.on_hold ? "운영 확인 중" : isClosed ? "마감" : vacancyLabel(match);
  const successDateLabel = matchDay.format(startTime);
  const direct = !searchParams.region && !searchParams.sort && !searchParams.sport;
  const schedule = formatTimeRange(match.start_at, match.duration_minutes);
  const formatLabel = getMatchFormatLabel(match);
  const requestLabel = activeRequest?.status === "confirmed"
    ? "참가 확정"
    : activeRequest?.status === "accepted"
      ? "검토 중 · 확정 대기"
      : activeRequest ? "모집자 확인 대기" : null;
  const actionCount = contactActions.length + 1;
  const compactActionButtons = actionCount === 3;

  const forTeam = activeRequest ? activeRequest.request_role === "team" :
    (match.total_slots === 0 || (match.team_remaining && (!match.remaining_slots || backContext.mode === "team")));
  const fee = forTeam ? (match.team_fee ?? 0) : match.fee;
  const feeLabel = fee === 0 ? "무료" : formatFee(fee);
  const kind = match.team_fee == null ? "개인 용병 모집" : match.total_slots ? "개인 용병 · 상대팀 모집" : "상대팀 모집";
  const position = assignedRoles(match).map(roleLabel).join(" · ") ||
    match.position_targets.map(getMatchPositionLabel).join(" · ") || "포지션 무관";
  const summary = [formatSportType(match.sport_type ?? "futsal"), formatLabel, getSkillLevelLabel(match.skill_level)].filter(Boolean).join(" · ");
  return (
    <div className="space-y-3 text-[#101828] min-[960px]:space-y-5">
      <ScreenHeader href={backHref} ariaLabel="홈으로 돌아가기" />
      {(direct || !profileCompletionEnabled || isClosed) && (
        <div className="flex flex-wrap items-center justify-between gap-x-2 text-sm text-[#556277]">
          <p className="min-w-0 leading-5">
            {match.on_hold ? "운영 확인 중이에요. 재개 안내 전에는 방문하지 마세요." :
              match.status === "cancelled" ? "경기가 취소됐어요. 방문하지 마세요." :
              unsupported ? "현재는 개인 용병 모집만 지원해요." :
              hasStarted ? "이미 시작된 경기예요." :
                isClosed ? "이 경기는 모집이 끝났어요." :
                  !profileCompletionEnabled ? "미리보기용 예시 경기입니다." : match.region_label + " · " + kind}
          </p>
          {direct && <Link className="inline-flex min-h-11 items-center font-bold text-[#244ff1]" href="/home">경기 목록 보기</Link>}
        </div>
      )}
      <div className={cn(styles.layout, actionCount > 1 && "max-[959px]:!pb-56")}>
        <div className="min-w-0 space-y-4">
          <section className={styles.ticket} aria-labelledby="match-title">
            <div className={cn(styles.ink, "p-5 sm:p-7")}>
              <PitchArt />
              <div className="relative">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={cn("rounded-lg px-2.5 py-1 text-[13px] font-extrabold",
                    isClosed ? "bg-[#e6ebf3] text-[#344361]" : "bg-[#c4fa35] text-[#101828]")}>
                    {spotLabel}
                  </span>
                  <span className="text-sm font-semibold text-[#e4ebff]">{summary}</span>
                </div>
                <h2 id="match-title" className="mt-4 text-[27px] leading-tight font-extrabold tracking-[-0.04em] wrap-anywhere sm:text-[36px]">
                  {match.title}
                </h2>
                <div className="mt-7 flex flex-wrap items-center gap-2 text-sm font-semibold text-[#ecf1ff]">
                  <CalendarDays aria-hidden className="size-4" />
                  {successDateLabel}
                  {!isClosed && match.minutesUntilStart <= 120 && (
                    <span className="ml-1 text-[#c4fa35]">{formatRelativeStart(match.minutesUntilStart)} 시작</span>
                  )}
                </div>
                <time dateTime={match.start_at}
                  className="mt-1 block text-[clamp(1.5rem,7vw,2.375rem)] leading-tight font-extrabold tracking-tight tabular-nums">
                  {schedule}
                </time>
              </div>
            </div>
            {backContext.groupSize === 2 && !isClosed && (
              <p className="px-4 pt-3 text-center text-sm font-semibold text-[#2044d4]">
                {match.remaining_slots >= 2 ? "친구와 한 명씩 따로 신청해 주세요. 확정도 각각 진행돼요." : "현재 개인 자리가 두 자리 미만이에요."}
              </p>
            )}
            <dl className={cn(styles.tear, "grid grid-cols-3 divide-x divide-[#e4e8f0] py-4 text-center sm:py-5")}>
              {[
                ["경기 시간", formatDurationMinutes(match.duration_minutes)],
                match.total_slots === 0 ? ["모집 대상", "상대팀 1팀"] : ["모집 포지션", position],
                ["연락 방식", getContactBadgeLabel(match.contact_type)],
              ].map(([label, value]) => (
                <div key={label} className="space-y-1 px-1.5">
                  <dt className="text-xs font-medium text-[#556277] sm:text-sm">{label}</dt>
                  <dd className="text-sm font-bold tracking-tight sm:text-base">{value}</dd>
                </div>
              ))}
            </dl>
            {(roleSummary(match) || match.team_fee != null) && (
              <div className="space-y-1 border-t border-[#e4e8f0] px-5 py-4 text-sm font-semibold">
                {match.total_slots > 0 && <p>개인 {isClosed ? "마감" : match.remaining_slots + "/" + match.total_slots + "자리 남음"} · 1인 {match.fee ? formatFee(match.fee) : "무료"}</p>}
                {!isClosed && roleSummary(match) && <p className="text-[#556277]">{roleSummary(match)}</p>}
                {match.team_fee != null && <p>상대팀 {!isClosed && match.team_remaining ? "1팀 모집" : "마감"} · 팀당 {match.team_fee ? formatFee(match.team_fee) : "무료"}</p>}
              </div>
            )}
          </section>

          <section className="surface-card space-y-4 rounded-[18px] p-5 sm:p-6">
            <div className="flex gap-3">
              <MapPin className="mt-0.5 size-5 shrink-0 text-[#244ff1]" aria-hidden />
              <div className="min-w-0">
                <h3 className="text-lg font-extrabold tracking-tight">경기장 안내</h3>
                <p className="mt-1 text-[15px] leading-6 font-medium">{match.address || match.region_label}</p>
                {mappable && match.region_slug === "suwon" && match.distanceKm > 0 && (
                  <p className="mt-1 text-sm text-[#556277]">수원시청에서 직선 {formatDistanceValue(match.distanceKm)}</p>
                )}
              </div>
            </div>
            {mappable && (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" aria-expanded={mapOpen} onClick={() => setMapOpen(open => !open)}
                    className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-[#edf1ff] px-3 py-2 text-sm font-bold text-[#2044d4] hover:bg-[#e2e9ff]">
                    <MapIcon size={17} aria-hidden />경기장 지도 {mapOpen ? "접기" : "보기"}
                  </button>
                  <FavoriteVenue venue={venue} profileId={resolvedProfile?.id ?? null} />
                </div>
                {mapOpen && <NaverMap points={[{ id: match.id, lat: venue.lat, lng: venue.lng, label: venue.name }]}
                  label={`${venue.name} 위치`} />}
              </>
            )}
            <NaverDirections {...venue} />
            <VenueIdentity venue={venue} canSearch={profileCompletionEnabled && !!resolvedProfile && !match.on_hold} />
            <VenueTerms match={match} />
            {profileCompletionEnabled && resolvedProfile && !isHost && !isClosed && <TrustSummary matchId={match.id} />}
            {!isClosed && (
              <div className="space-y-1 border-t border-[#e4e8f0] pt-2 empty:hidden">
                {profileCompletionEnabled && isHost && <HostGameLink matchId={match.id} />}
                {!match.on_hold && <ShareMatch match={match} />}
              </div>
            )}
          </section>

          <section className="surface-card rounded-[18px] p-5 sm:p-6">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="grid size-10 shrink-0 place-items-center rounded-full bg-[#edf1ff] text-[#244ff1]">
                <UserRound aria-hidden className="size-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-lg font-bold tracking-tight wrap-anywhere">모집자 {match.organizer?.nickname ?? ""}</h3>
                {requestLabel && <p className="text-sm font-bold text-[#244ff1]">{requestLabel}</p>}
              </div>
              {!isHost && <Link prefetch={false} href={`/safety?match=${encodeURIComponent(match.id)}&target=${encodeURIComponent(match.creator_profile_id)}`}
                className="inline-flex min-h-11 items-center text-sm font-medium text-[#556277] underline underline-offset-4">신고·차단</Link>}
            </div>
            {match.note && (
              <p className="mt-4 rounded-xl bg-[#f4f6fa] p-4 text-[15px] leading-6 whitespace-pre-wrap wrap-anywhere">{match.note}</p>
            )}
            <p className="mt-3 text-sm leading-6 text-[#556277]">
              {isHost ? "내가 올린 경기예요. 내 활동에서 참여 요청을 확인하세요."
                : isClosed && !activeRequest ? "다른 경기의 모집 정보를 확인해 주세요." : contactDescription}
            </p>
          </section>
        </div>

        <aside aria-label="경기 참여" className={styles.dock}>
          <div className="mb-5 hidden space-y-3 border-b border-[#e4e8f0] pb-5 min-[960px]:block">
            <p className="text-sm font-semibold text-[#244ff1]">{isHost ? "내 모집" : requestLabel ?? "참여 정보"}</p>
            <p className="text-xl font-extrabold tracking-tight wrap-anywhere">{match.title}</p>
            <p className="text-sm leading-6 font-medium text-[#556277] tabular-nums">{successDateLabel} · {schedule}</p>
          </div>
          {error || access.error ? (
            <p role="alert" className="mb-2 rounded-xl bg-[#fff0e9] px-3 py-2 text-sm font-semibold text-[#923415]">
              {error || access.error}
            </p>
          ) : null}
          <div className={cn("grid items-center gap-3 min-[960px]:gap-5", actionCount === 1 && styles.singleAction)}>
            <div className="flex flex-wrap items-center justify-between">
              <p className="text-[13px] font-medium text-[#556277] min-[960px]:text-[15px]">{forTeam ? "팀당 참가비" : "1인 참가비"}</p>
              <strong className="text-xl font-extrabold tracking-tight tabular-nums min-[960px]:text-2xl">{feeLabel}</strong>
            </div>
            <div ref={actionsRef} className={cn(
              "grid min-w-0 gap-2",
              actionCount === 3 ? "grid-cols-2 min-[400px]:grid-cols-3 min-[960px]:grid-cols-2" : actionCount === 2 ? "grid-cols-2" : "grid-cols-1",
            )}>
              {contactActions.map((action) => (
                <ContactButton key={action.kind} access={access} action={action} variant="secondary" size="lg"
                  className={cn("gap-1.5 px-1.5", compactActionButtons ? "text-sm" : "text-[15px]")}>
                  {action.kind === "call" ? (
                    <Phone aria-hidden="true" className="h-4 w-4" />
                  ) : (
                    <MessageCircleMore aria-hidden="true" className="h-4 w-4" />
                  )}
                </ContactButton>
              ))}
              {isHost ? (
                <Button asChild size="lg">
                  <Link href={`/activity?tab=listings&highlight=${match.id}`}>내 모집 보기</Link>
                </Button>
              ) : activeRequest ? (
                <Button asChild size="lg" className={cn("px-1.5", compactActionButtons && "col-span-2 text-sm min-[400px]:col-span-1 min-[960px]:col-span-2")}>
                  <Link href={`/activity?highlight=${activeRequest.id}`}>내 참여 보기</Link>
                </Button>
              ) : isClosed ? (
                <Button asChild size="lg">
                  <Link href={backHref}>다른 공석 보기</Link>
                </Button>
              ) : (
                <Button
                  size="lg"
                  type="button"
                  disabled={!demoReady || checking || joinSubmitPending || !personalizationReady}
                  aria-haspopup="dialog"
                  onClick={checkEnrollment}
                >
                  {joinSubmitPending ? "요청 중..." : "참여 요청"}
                </Button>
              )}
            </div>
          </div>
          {!isHost && !isClosed && !activeRequest && (
            <p className="mt-3 hidden text-center text-[13px] font-medium text-[#556277] min-[960px]:block">
              모집자가 자리를 확정하면 참가할 수 있어요.
            </p>
          )}
        </aside>
      </div>

      {entryAccess && (
        <Sheet open onOpenChange={open => { if (!open) setEntryAccess(null); }}>
          <SheetContent>
            <SheetTitle className="text-lg font-bold">경기 신청</SheetTitle>
            <SheetDescription className="mt-1 mb-3 break-keep text-sm text-[#556277]">{match.title}</SheetDescription>
            <EnrollmentGate initialAccess={entryAccess}>
              <Button className="w-full" onClick={() => { setEntryAccess(null); void trackBeta("detail_open", matchId); reviewJoin(); }}>참여 정보 확인하기</Button>
            </EnrollmentGate>
          </SheetContent>
        </Sheet>
      )}
      {reviewOpen && resolvedProfile && (
        <MatchReviewSheet
          kind="join"
          match={match}
          profile={resolvedProfile}
          demo={!profileCompletionEnabled}
          pending={joinSubmitPending}
          onCancel={() => setReviewOpen(false)}
          onConfirm={submitJoin}
        />
      )}

      <Sheet open={successSheetOpen} onOpenChange={setSuccessSheetOpen}>
        <SheetContent>
          <div className="space-y-5">
            <div>
              <div className="mb-4 grid size-12 place-items-center rounded-full bg-[#c4fa35] text-[#101828]">
                <Check aria-hidden className="size-6" strokeWidth={3} />
              </div>
              <SheetTitle className="text-[1.35rem] font-bold tracking-[-0.04em] text-[#101828]">
                참여 요청을 전송했어요
              </SheetTitle>
              <SheetDescription className="mt-2 text-sm leading-6 text-[#556277]">
                모집자가 수락하면 참가가 확정되고 연락처를 볼 수 있어요. 내 활동에서 결과를 확인하세요.
              </SheetDescription>
            </div>

            <div className="rounded-xl bg-[#f4f6fa] p-4">
              <p className="text-sm font-bold text-[#101828]">{match.title}</p>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[#556277]">
                <span>{successDateLabel}</span>
                <span aria-hidden="true">·</span>
                <span>
                  {schedule}
                </span>
                <span aria-hidden="true">·</span>
                <span>{activeRequest?.request_role && roleLabel(activeRequest.request_role) + " · "}참가비 {feeLabel}</span>
              </div>
            </div>

            <div className="flex gap-2">
              <Button
                asChild
                className="flex-1 px-2"
                size="lg"
                variant="secondary"
              >
                <Link
                  href={`/activity?highlight=${successRequestId ?? match.id}`}
                >
                  내 참여 보기
                </Link>
              </Button>
              {contactActions[0] ? (
                <ContactButton access={access} action={contactActions[0]} className="flex-1" size="lg" />
              ) : (
                <Button
                  className="flex-1"
                  size="lg"
                  type="button"
                  onClick={() => setSuccessSheetOpen(false)}
                >
                  확인
                </Button>
              )}
            </div>
          </div>
        </SheetContent>
      </Sheet>

      <ProfileCompletionSheet
        open={profileSheetOpen}
        onOpenChange={setProfileSheetOpen}
        profile={resolvedProfile}
        title="참여하려면 기본 정보가 필요해요"
        description="모집자에게 닉네임과 연령대, 실력이 표시돼요. 저장 후 참여 내용을 확인하세요."
        onCompleted={(profile) => {
          setState((currentState) =>
            mergePersonalizedState(currentState, profile, null),
          );

          setReviewOpen(true);
        }}
      />
    </div>
  );
}

function DemoMatchDetailScreen(props: {
  matchId: string;
  searchParams: Record<string, string | undefined>;
  referenceNow: number;
}) {
  const { state, actions, hydrated } = useDemoApp();

  return (
    <MatchDetailBody
      {...props}
      key={props.matchId + (hydrated ? "-ready" : "-initial")}
      initialState={state}
      demoReady={hydrated}
      onSubmitParticipation={async (requestRole) => {
        const request = actions.submitParticipation({
          matchId: props.matchId,
          requestRole,
          requestedCount: 1,
          message: "",
        });

        return request.id;
      }}
    />
  );
}

export function MatchDetailScreen({
  matchId,
  searchParams,
  referenceNow,
  stateSnapshot,
  hydratePersonalState = false,
}: {
  matchId: string;
  searchParams: Record<string, string | undefined>;
  referenceNow: number;
  stateSnapshot?: DemoAppState | null;
  hydratePersonalState?: boolean;
}) {
  useLayoutEffect(() => {
    if (stateSnapshot === null) {
      captureMatchInvite(matchId, false);
      takeReviewIntent(matchId);
    }
  }, [matchId, stateSnapshot]);
  // null means a missing database record. Only undefined belongs to demo mode.
  if (stateSnapshot === null) {
    return <MissingMatch href={`/home?${feedQuery(parseFeedContext(searchParams), searchParams.view === "map", searchParams.venue)}`} />;
  }

  if (stateSnapshot) {
    return (
      <MatchDetailBody
        key={matchId}
        matchId={matchId}
        searchParams={searchParams}
        referenceNow={referenceNow}
        initialState={stateSnapshot}
        profileCompletionEnabled
        hydratePersonalState={hydratePersonalState}
        onSubmitParticipation={async (requestRole) => {
          const request = unwrapAction(await submitParticipationAction({
            matchId,
            termsVersion: stateSnapshot.matches.find((row) => row.id === matchId)?.terms_version,
            requestRole,
            requestedCount: 1,
            message: "",
          }));

          return request.id;
        }}
      />
    );
  }

  return (
    <DemoMatchDetailScreen
      matchId={matchId}
      referenceNow={referenceNow}
      searchParams={searchParams}
    />
  );
}
