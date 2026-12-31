"use client";

import { unwrapAction } from "@/lib/errors";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, MapPin, MessageCircleMore, Phone, UserRound } from "lucide-react";

import { getEnrollmentAction } from "@/app/actions/account";
import { EnrollmentGate } from "@/components/profile/enrollment-gate";
import { VenueTerms } from "@/components/match/venue-terms";
import { trackBeta } from "@/lib/beta-events";
import { submitParticipationAction } from "@/app/actions/requests";
import { ScreenHeader } from "@/components/app/screen-header";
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
import { buildContextQuery, parseFeedContext } from "@/lib/context";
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
import type { DemoAppState, Profile } from "@/lib/types";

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
        <h2 className="text-lg font-bold text-[#092e27]">경기를 찾을 수 없어요.</h2>
        <p className="mt-1 text-sm text-[#50635d]">모집이 끝났거나 삭제된 경기일 수 있어요.</p>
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
  hydratePersonalState = false,
}: {
  matchId: string;
  searchParams: Record<string, string | undefined>;
  referenceNow: number;
  initialState: DemoAppState;
  onSubmitParticipation: () => Promise<string>;
  profileCompletionEnabled?: boolean;
  hydratePersonalState?: boolean;
}) {
  const [snapshot, setState] = useState(initialState);
  const [personalizationReady, setPersonalizationReady] =
    useState(!hydratePersonalState);
  const [profileSheetOpen, setProfileSheetOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  useEffect(() => { if (profileCompletionEnabled) trackBeta("detail_open", matchId); }, [profileCompletionEnabled, matchId]);
  async function checkEnrollment() {
    if (!profileCompletionEnabled) return reviewJoin();
    if (checking) return;
    setChecking(true);
    try {
      const status = await getEnrollmentAction();
      if (status.enrolled && !status.suspended) reviewJoin();
      else setInviteOpen(true);
    } catch {
      setError("초대 상태를 확인하지 못했어요. 다시 시도해 주세요.");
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

  const match = useMemo(
    () => getMatchMetaForState(state, matchId, clock),
    [matchId, clock, state],
  );
  const backContext = parseFeedContext(searchParams);
  const backHref = `/home?${buildContextQuery({ ...backContext, lat: undefined, lng: undefined })}`;
  const resolvedProfile = getCurrentProfile(state) ?? null;
  const activeRequest = match
    ? getActiveParticipationForMatch(state, match.id, resolvedProfile?.id ?? "")
    : undefined;
  const connected = activeRequest?.status === "accepted" || activeRequest?.status === "confirmed";
  const access = useContactAccess(resolvedProfile?.id, activeRequest, match, clock, profileCompletionEnabled);
  const contactActions = access.actions;
  const contactDescription = contactActions.length
    ? activeRequest?.status === "confirmed"
      ? "참여가 확정됐어요. 경기 전 모집자에게 연락하세요."
      : "모집자에게 연락한 뒤 내 활동에서 자리 확정을 확인하세요."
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
    if (match.status !== "open" || match.remaining_slots <= 0 || Date.parse(match.start_at) <= now) {
      setError("모집이 끝난 경기예요. 다른 경기를 확인해 주세요.");
      return;
    }
    if (profileCompletionEnabled && !isProfileComplete(resolvedProfile)) {
      setProfileSheetOpen(true);
      return;
    }
    setReviewOpen(true);
  }

  async function submitJoin() {
    if (!match || !reviewOpen || joinLock.current || activeRequest || !resolvedProfile) return;
    const now = Date.now();
    setClock(now);
    if (match.status !== "open" || match.remaining_slots <= 0 || Date.parse(match.start_at) <= now) {
      setReviewOpen(false);
      setError("모집이 끝난 경기예요. 다른 경기를 확인해 주세요.");
      return;
    }

    joinLock.current = true;
    setError("");
    setJoinSubmitPending(true);

    try {
      const requestId = await onSubmitParticipation();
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
            message: "",
            status: "pending",
            created_at: createdAt,
          },
          ...currentState.participationRequests,
        ],
      }));
      setSuccessRequestId(requestId);
      setSuccessSheetOpen(true);
    } catch (submitError) {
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
  const startTime = Date.parse(match.start_at);
  const unsupported = match.listing_type !== "mercenary" || match.mode !== "solo";
  const hasStarted = startTime <= clock;
  const isClosed = unsupported || match.status !== "open" || match.remaining_slots <= 0 || hasStarted;
  const spotLabel = isClosed ? "마감" : `${match.remaining_slots}자리 남음`;
  const successDateLabel = matchDay.format(startTime);
  const direct = !searchParams.region && !searchParams.sort && !searchParams.sport;
  const schedule = formatTimeRange(match.start_at, match.duration_minutes);
  const formatLabel = getMatchFormatLabel(match);
  const requestLabel = activeRequest?.status === "confirmed"
    ? "참가 확정"
    : activeRequest?.status === "accepted"
      ? "연락처 공유 · 확정 대기"
      : activeRequest ? "모집자 확인 대기" : null;
  const actionCount = contactActions.length + 1;
  const compactActionButtons = actionCount === 3;

  return (
    <div className="space-y-3 pb-24 text-[#092e27]">
      <ScreenHeader href={backHref} ariaLabel="홈으로 돌아가기" />
      {(direct || !profileCompletionEnabled || isClosed) && (
        <div className="flex flex-wrap items-center justify-between gap-x-2 text-sm text-[#50635d]">
          <p className="min-w-0 leading-5">
            {unsupported ? "현재는 개인 용병 모집만 지원해요." :
              hasStarted ? "이미 시작된 경기예요." :
                isClosed ? "이 경기는 모집이 끝났어요." :
                  !profileCompletionEnabled ? "미리보기용 예시 경기입니다." : "풋링크 · 수원 개인 용병 모집"}
          </p>
          {direct && <Link className="inline-flex min-h-11 items-center font-bold text-[#092e27] underline underline-offset-4" href="/home">경기 목록 보기</Link>}
        </div>
      )}
      <section className="shell-card rounded-[20px] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-semibold text-[#dcebe6]">
            {[formatSportType(match.sport_type ?? "futsal"), formatLabel, getSkillLevelLabel(match.skill_level)].filter(Boolean).join(" · ")}
          </span>
          <span className={cn(
            "rounded-lg px-2.5 py-1 text-sm font-bold text-[#092e27]",
            isClosed ? "bg-[#e6ede9]" : "bg-[#c5fb5c]",
          )}>
            {spotLabel}
          </span>
        </div>
        <h2 className="mt-4 text-[25px] font-extrabold leading-tight tracking-tight">{match.title}</h2>
        <div className="mt-5 flex items-start gap-2.5 border-t border-white/20 pt-4">
          <CalendarDays aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-[#c5fb5c]" />
          <div>
            <p className="text-[15px] font-semibold">{successDateLabel}</p>
            <time dateTime={match.start_at} className="mt-0.5 block text-xl font-bold tabular-nums">
              {schedule}
            </time>
            <p className="mt-1 flex flex-wrap gap-x-2 text-sm text-[#dcebe6]">
              <span>{formatDurationMinutes(match.duration_minutes)} 경기</span>
              {!isClosed && match.minutesUntilStart <= 120 && (
                <span className="font-semibold text-[#c5fb5c]">{formatRelativeStart(match.minutesUntilStart)} 시작</span>
              )}
            </p>
          </div>
        </div>
      </section>

      <section className="surface-card rounded-[20px] p-4">
        <dl className="space-y-4">
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-sm font-medium text-[#50635d]">1인 참가비</dt>
            <dd className="text-xl font-extrabold tabular-nums">{match.fee === 0 ? "무료" : formatFee(match.fee)}</dd>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="shrink-0 text-sm font-medium text-[#50635d]">모집 포지션</dt>
            <dd className="text-right text-[15px] font-bold">
              {match.position_targets.map(getMatchPositionLabel).join(" · ") || "포지션 무관"}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-sm font-medium text-[#50635d]">연락 방식</dt>
            <dd className="text-[15px] font-bold">{getContactBadgeLabel(match.contact_type)}</dd>
          </div>
        </dl>
        <div className="mt-4 flex items-start gap-2.5 border-t border-[#e1e9e4] pt-4">
          <MapPin aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="text-[15px] font-semibold leading-6">{match.address || match.region_label}</p>
            {match.distanceKm > 0 && (
              <p className="mt-1 text-sm text-[#50635d]">수원시청에서 직선 {formatDistanceValue(match.distanceKm)}</p>
            )}
          </div>
        </div>
        {match.venue_confirmed && <div className="mt-3"><VenueTerms match={match} /></div>}
        {!isClosed && (
          <div className="mt-3 border-t border-[#e1e9e4] pt-2 empty:hidden">
            <ShareMatch matchId={match.id} title={match.title} />
          </div>
        )}
      </section>

      <section className="surface-card rounded-[20px] p-4">
        <div className="flex flex-wrap items-center gap-2">
          <UserRound aria-hidden="true" className="h-5 w-5 shrink-0" />
          <h3 className="text-base font-bold">모집자 {match.organizer?.nickname ?? ""}</h3>
          {requestLabel && <span className="rounded-lg bg-[#e3f7c2] px-2 py-1 text-sm font-bold">{requestLabel}</span>}
        </div>
        <p className="mt-2 text-sm leading-6 text-[#50635d]">
          {isHost ? "내가 올린 경기예요. 내 활동에서 참여 요청을 확인하세요."
            : isClosed && !activeRequest ? "다른 경기의 모집 정보를 확인해 주세요." : contactDescription}
        </p>
        {!isHost && <Link href={`/safety?match=${match.id}&target=${match.creator_profile_id}`}
          className="inline-flex min-h-11 items-center text-sm font-semibold text-[#52635e] underline underline-offset-4">신고·차단</Link>}
        {match.note && (
          <div className="mt-4 border-t border-[#e1e9e4] pt-4">
            <h3 className="text-sm font-bold">모집자 메모</h3>
            <p className="mt-1 whitespace-pre-wrap text-[15px] leading-6 text-[#405b51]">{match.note}</p>
          </div>
        )}
      </section>

      <div className="action-dock safe-bottom fixed inset-x-0 bottom-0 z-40 mx-auto w-full max-w-[var(--app-width)] rounded-t-[20px] px-4 pt-3">
        {error || access.error ? (
          <p role="alert" className="mb-2 rounded-xl bg-[#fff0e9] px-3 py-2 text-sm font-semibold text-[#923415]">
            {error || access.error}
          </p>
        ) : null}
        <div className={cn(
          "grid gap-2",
          actionCount === 3 ? "grid-cols-2 min-[380px]:grid-cols-3" : actionCount === 2 ? "grid-cols-2" : "grid-cols-1",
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
            <Button asChild size="lg" className={cn("px-1.5", compactActionButtons && "col-span-2 text-sm min-[380px]:col-span-1")}>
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
              disabled={checking || joinSubmitPending || !personalizationReady}
              aria-haspopup="dialog"
              onClick={checkEnrollment}
            >
              {joinSubmitPending ? "요청 중..." : "참여 요청"}
            </Button>
          )}
        </div>
      </div>

      {inviteOpen && (
        <Sheet open onOpenChange={setInviteOpen}>
          <SheetContent>
            <SheetTitle className="text-lg font-bold">참여 자격 확인</SheetTitle>
            <SheetDescription className="my-3 text-sm">초대받은 계정으로 신청할 수 있어요.</SheetDescription>
            <EnrollmentGate>
              <Button className="w-full" onClick={() => { setInviteOpen(false); void trackBeta("detail_open", matchId); reviewJoin(); }}>참여 정보 확인하기</Button>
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
              <SheetTitle className="text-[1.35rem] font-bold tracking-[-0.04em] text-[#092e27]">
                참여 요청을 전송했어요
              </SheetTitle>
              <SheetDescription className="mt-2 text-sm leading-6 text-[#50635d]">
                모집자가 요청을 수락하면 연락처를 확인할 수 있어요. 연락한 뒤 내 활동에서 자리 확정을 확인하세요.
              </SheetDescription>
            </div>

            <div className="surface-subcard rounded-[1.25rem] px-4 py-4">
              <p className="text-sm font-bold text-[#092e27]">{match.title}</p>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[#50635d]">
                <span>{successDateLabel}</span>
                <span aria-hidden="true">·</span>
                <span>
                  {schedule}
                </span>
                <span aria-hidden="true">·</span>
                <span>참가비 {formatFee(match.fee)}</span>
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
      onSubmitParticipation={async () => {
        const request = actions.submitParticipation({
          matchId: props.matchId,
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
  // null means a missing database record. Only undefined belongs to demo mode.
  if (stateSnapshot === null) {
    return <MissingMatch href="/home" />;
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
        onSubmitParticipation={async () => {
          const request = unwrapAction(await submitParticipationAction({
            matchId,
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
