"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, Check, LockKeyhole, LockKeyholeOpen, RotateCcw } from "lucide-react";
import { PitchArt } from "@/components/match/pitch-art";
import { Button, ChoiceButton } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getNotificationsForCurrentProfile, getParticipationForMatch } from "@/lib/demo-state/selectors";
import {
  cancelEntireMatch, cancelParticipationConfirmation, confirmParticipation, markNotificationsRead,
  rejectParticipation, requestCancellation, submitParticipation, sweepDemoLifecycle, switchProfile,
  withdrawParticipation,
} from "@/lib/demo-state/store";
import { kstDateId } from "@/lib/kst";
import { canViewSharedContact } from "@/lib/shared-contact";
import type { DemoAppState, Match, ParticipationRequest } from "@/lib/types";
import { formatFee, formatTimeRange } from "@/lib/utils";
import { emptyPractice, host, openPractice, sample } from "./practice-game";

const card = "surface-card min-w-0 space-y-3 p-4 sm:p-5";
const heading = "text-lg font-extrabold tracking-tight";
const label = "block min-w-0 space-y-1.5 font-bold";
const alert = "rounded-xl bg-[#fff3df] p-3 font-semibold text-[#743607]";
const layout = "grid min-w-0 items-start gap-4 text-sm leading-6 min-[960px]:grid-cols-[2fr_3fr] min-[960px]:gap-6";

function Listing({ now, onCreate }: { now: number; onCreate: (state: DemoAppState) => void }) {
  const [fields, setFields] = useState(() => sample(now));
  const [error, setError] = useState("");
  // Leave controls unnamed so native form fallback can't put any input into the URL.
  function bind(key: keyof typeof fields) {
    return {
      value: fields[key],
      onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
        setFields({ ...fields, [key]: event.currentTarget.value });
        setError("");
      },
    };
  }
  return (
    <form className={card} autoComplete="off" onSubmit={event => {
      event.preventDefault();
      try {
        onCreate(openPractice(fields));
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "모집 조건을 확인해 주세요.");
      }
    }}>
      <h2 className={heading}>모집자 · 용병 모집</h2>
      <label className={label}>가상 구장 이름<Input required maxLength={32} {...bind("venue")} /></label>
      <div className="grid min-w-0 gap-3 min-[420px]:grid-cols-2">
        <label className={label}>경기 날짜<Input type="date" min={kstDateId(now)} required {...bind("date")} /></label>
        <label className={label}>시작 시각 (한국)<Input type="time" required {...bind("time")} /></label>
        <fieldset className="min-w-0">
          <legend className="mb-1.5 font-bold">모집 인원</legend>
          <div className="grid grid-cols-2 gap-2">
            {["1", "2"].map(slots => <ChoiceButton className="min-h-12" key={slots} selected={fields.slots === slots}
              onClick={() => setFields({ ...fields, slots })}>{slots}명</ChoiceButton>)}
          </div>
        </fieldset>
        <label className={label}>1인 참가비 (원)<Input inputMode="numeric" maxLength={6} required {...bind("fee")} /></label>
      </div>
      <label className={label}>취소·환불 기준<Input required maxLength={80} {...bind("policy")} /></label>
      <label className={label}>현장 안전 수칙<Input required maxLength={80} {...bind("safety")} /></label>
      <p className="text-muted">실내 풋살 5대5 · 2시간 · 현장 정산<br />실제 연락처나 개인정보는 입력하지 마세요.</p>
      {error && <p role="alert" className={alert}>{error}</p>}
      <Button className="w-full" size="lg" type="submit">가상 경기 등록</Button>
    </form>
  );
}

function Ticket({ game }: { game?: Match }) {
  const active = game?.status === "open" || game?.status === "matched";
  return (
    <div className="min-w-0 space-y-3">
      <section className="relative overflow-hidden rounded-[18px] bg-[#101b35] p-5 text-white sm:p-6">
        <PitchArt />
        <div className="relative space-y-2">
          <span className="inline-block rounded-full bg-[#c4fa35] px-2.5 py-0.5 text-xs font-extrabold text-[#101828]">연습 전용</span>
          <h2 className="text-[22px] leading-8 font-extrabold tracking-tight">{game?.title ?? "모집과 신청을 한 경기에서 연습하기"}</h2>
          {game ? <>
            <p className="font-medium tabular-nums">{kstDateId(Date.parse(game.start_at))} · {formatTimeRange(game.start_at)}</p>
            <p>풋살 5대5 · 현장 정산 · {game.fee ? formatFee(game.fee) : "무료"}</p>
            <p role="status" className="mt-4 border-t border-white/20 pt-3 text-base font-bold text-[#c4fa35]">
              {active ? `남은 자리 ${game.remaining_slots} / ${game.total_slots} · ${game.remaining_slots ? "모집 중" : "모집 마감"}`
                : game.status === "cancelled" ? "경기 취소 완료" : "경기 시작 · 연락처 공개 종료"}
            </p>
          </> : <p className="max-w-xs text-[#e0e8fa]">예시 그대로 등록하거나 조건을 바꿔 보세요. 등록 후 모집자와 선수 두 명의 화면을 오갈 수 있어요.</p>}
        </div>
      </section>
      {game && <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 px-1">
        <dt className="font-bold">취소·환불</dt><dd>{game.cancel_policy}</dd>
        <dt className="font-bold">현장 안전</dt><dd>{game.venue_rules}</dd>
      </dl>}
      <p className="px-1 text-muted">이 화면에서만 진행돼요. 실제 등록·알림 전송·출시 확인표 저장은 없어요. 새로고침하면 초기화돼요.</p>
    </div>
  );
}

type Round = { state: DemoAppState; game: Match; run: (action: () => DemoAppState) => void };

function statusText(request: ParticipationRequest) {
  if (request.status === "withdrawn") return request.cancellation_requested_at ? "참가 취소 완료" : "신청 철회";
  if (request.status === "confirmed") return request.cancellation_requested_at ? "취소 승인 대기" : "참가 확정";
  if (request.status === "expired") return "신청 종료";
  if (request.status === "rejected") return "신청 거절";
  return "모집자 확인 대기";
}

function Host({ state, game, run }: Round) {
  const ended = ["cancelled", "closed"].includes(game.status);
  const requests = state.profiles.slice(1).map(profile => ({
    nickname: profile.nickname, request: getParticipationForMatch(state, game.id, profile.id),
  }));
  return (
    <section className="space-y-3" aria-label="모집자 화면 · 내 모집">
      <h2 className={heading}>내 모집</h2>
      <p className="text-muted">{ended ? "다시 연습하려면 아래에서 초기화하세요."
        : requests.some(row => row.request) ? "선수별로 화면을 바꿔 연락처와 알림을 비교해 보세요."
          : "위에서 초록별이나 파랑새를 선택해 참가를 신청하세요. 모집자 화면으로 돌아오면 신청을 처리할 수 있어요."}</p>
      {requests.map(({ nickname, request }) => (
        <article key={nickname} aria-label={nickname} className="space-y-2 rounded-xl bg-[#f4f6fa] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-base">{nickname}</strong>
            <span className="font-semibold text-[#17389f]">{request ? statusText(request) : "신청 전"}</span>
          </div>
          {request?.status === "pending" && (
            <div className="grid grid-cols-[1fr_1.6fr] gap-2">
              <Button variant="secondary" onClick={() => run(() => rejectParticipation(state, request.id).state)}>거절</Button>
              <Button onClick={() => run(() => confirmParticipation(state, request.id).state)}>참가 확정</Button>
            </div>
          )}
          {!ended && request?.status === "confirmed" && request.cancellation_requested_at &&
            <Button className="w-full" onClick={() => run(() => cancelParticipationConfirmation(state, request.id).state)}>참가 취소 승인</Button>}
        </article>
      ))}
      {!ended && <button type="button" className="min-h-11 font-bold text-[#a32d26]" onClick={() => {
        if (window.confirm("가상 경기를 취소할까요? 모든 신청이 종료되고 연락처가 가려져요.")) run(() => cancelEntireMatch(state, game.id).state);
      }}>경기 전체 취소</button>}
    </section>
  );
}

function Player({ state, game, run, now }: Round & { now: number }) {
  const request = getParticipationForMatch(state, game.id);
  const pending = request?.status === "pending";
  const confirmed = request && canViewSharedContact(state.currentProfileId, request, game, now);
  return (
    <section className="space-y-3" aria-label="선수의 참가 신청">
      <h2 className={heading}>{request ? statusText(request) : "참가 신청"}</h2>
      {confirmed ? (
        <div className="rounded-xl bg-[#e7f7ef] p-3 text-[#105d46]">
          <p className="flex items-center gap-2 font-bold"><LockKeyholeOpen size={16} aria-hidden />모집자 연락처 공개</p>
          <p className="text-base font-bold">010-XXXX-XXXX · 가상 번호</p>
          <p>경기 시작 전까지 보여요. 취소가 승인되면 바로 가려져요.</p>
        </div>
      ) : (
        <p className="flex items-center gap-2 rounded-xl bg-[#f4f6fa] p-3 font-semibold text-muted">
          <LockKeyhole size={16} aria-hidden />모집자 연락처 비공개
        </p>
      )}
      {pending ? <>
        <p>아직 자리는 줄지 않았어요. 모집자 화면에서 신청을 확정하세요.</p>
        <Button variant="secondary" className="w-full" onClick={() => run(() => withdrawParticipation(state, request.id).state)}>신청 철회</Button>
      </> : confirmed ? request.cancellation_requested_at
        ? <p>모집자 화면에서 취소를 승인하세요. 승인 전까지 자리는 유지돼요.</p>
        : <Button className="w-full" variant="secondary" onClick={() => run(() => requestCancellation(state, request.id).state)}>참가 취소 요청</Button>
        : game.status === "open" ? <>
          <p>모집자가 확정하면 한 자리가 줄고 가상 연락처가 보여요.</p>
          <Button className="w-full" onClick={() => run(() => submitParticipation(state, {
            matchId: game.id, requestedCount: 1, message: "",
          }).state)}>참여 요청 보내기</Button>
        </> : <p>지금은 신청할 수 없어요.</p>}
    </section>
  );
}

function Inbox({ state, run }: Round) {
  const notices = getNotificationsForCurrentProfile(state);
  return (
    <section className={card} aria-label="연습 알림">
      <h2 className="flex items-center gap-2 font-bold text-base"><Bell size={18} aria-hidden />연습 알림</h2>
      {notices.length === 0 && <p className="text-muted">이 역할에 도착한 알림이 없어요.</p>}
      {notices.map(notice => (
        <div key={notice.id} className="space-y-1 border-t border-[#e0e5ef] pt-2">
          <p className="font-bold">{notice.title}</p>
          <p className="text-muted">{notice.body}</p>
          {notice.read_at ? <p className="flex items-center gap-1 font-bold text-[#105d46]"><Check size={16} aria-hidden />확인 완료</p>
            : <Button size="sm" variant="subtle" onClick={() => run(() => markNotificationsRead(state, [notice.id]))}>안내 확인했어요</Button>}
        </div>
      ))}
    </section>
  );
}

export function Practice({ initialTime }: { initialTime: string }) {
  const [state, setState] = useState(emptyPractice);
  const [now, setNow] = useState(() => Date.parse(initialTime));
  const [error, setError] = useState("");
  const top = useRef<HTMLDivElement>(null);
  const game = state.matches[0];
  const start = game && Date.parse(game.start_at);

  useEffect(() => {
    if (!start || start <= now) return;
    const tick = () => {
      const time = Date.now();
      setNow(time);
      setState(previous => sweepDemoLifecycle(previous, time));
    };
    const timer = window.setTimeout(tick, Math.max(0, Math.min(start - Date.now(), 2_147_483_647)));
    window.addEventListener("pageshow", tick);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pageshow", tick);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [start, now]);

  const run = useCallback((action: () => DemoAppState) => {
    const time = Date.now();
    setNow(time);
    try {
      setState(sweepDemoLifecycle(action(), time));
      setError("");
    } catch {
      setState(previous => sweepDemoLifecycle(previous, time));
      setError("경기 상태가 바뀌었어요. 남은 자리와 신청 상태를 다시 확인하세요.");
    }
  }, []);

  function restart(next: DemoAppState) {
    run(() => next);
    top.current?.focus();
    top.current?.scrollIntoView({ block: "start" });
  }

  const round = { state, game, run };
  return (
    <div ref={top} tabIndex={-1} className={layout}>
      <Ticket game={game} />
      {!game ? <Listing now={now} onCreate={restart} /> : (
        <div className="min-w-0 space-y-3">
          <div className={card}>
            <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="가상 역할 선택">
              {state.profiles.map(profile => {
                const unread = state.notifications.some(item => item.profile_id === profile.id && !item.read_at);
                return <ChoiceButton key={profile.id} selected={profile.id === state.currentProfileId} className="relative min-h-14 flex-col"
                  onClick={() => run(() => switchProfile(state, profile.id))}>
                  {profile.nickname}
                  {unread && <span className="ml-1 inline-block size-2 rounded-full bg-[#f7723a] align-middle"><span className="sr-only">새 알림</span></span>}
                </ChoiceButton>;
              })}
            </div>
            {error && <p role="alert" className={alert}>{error}</p>}
            <div aria-live="polite">
              {state.currentProfileId === host ? <Host {...round} /> : <Player {...round} now={now} />}
            </div>
          </div>
          <Inbox {...round} />
          <Button variant="secondary" className="w-full gap-2" onClick={() => restart(emptyPractice())}>
            <RotateCcw size={17} aria-hidden />연습 초기화
          </Button>
        </div>
      )}
    </div>
  );
}
