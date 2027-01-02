"use client";

import { useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Megaphone, RotateCcw, UserRound } from "lucide-react";
import { PitchArt } from "@/components/match/pitch-art";
import { SheetClose } from "@/components/ui/sheet";
import styles from "./try-match.module.css";

type Role = "play" | "host";
type Phase = "ready" | "pending" | "confirmed" | "cancelling" | "cancelled" | "withdrawn";

const guide = {
  play: [
    ["경기 조건 확인하기", "현장에서 1만 원을 내요. 확정 전에는 바로 철회할 수 있고, 확정 후에는 모집자의 취소 승인이 필요해요."],
    ["한 명씩 참가 신청하기", "실제 경기에서 모집자는 신청한 선수의 닉네임과 연령대, 실력을 볼 수 있어요."],
    ["내 활동에서 확인하기", "모집자가 수락하면 한 자리가 확정돼요. 신청자와 모집자 화면을 번갈아 확인해 보세요."],
  ],
  host: [
    ["구장과 시간 정하기", "저녁 8시부터 2시간 동안 실내 코트를 예약했어요. 5대5 경기에 두 명이 더 필요해요."],
    ["빈자리 모집하기", "참가비와 취소 조건을 확인하고 모집 글을 올려요. 신청이 들어와도 확정하기 전엔 자리가 그대로예요."],
    ["참가자 확정하기", "명단을 보고 한 명씩 확정해요. 가상의 선수가 신청한 상황을 체험해 보세요."],
  ],
};

type Turn = {
  heading: string;
  body: string;
  button: string;
  nextRole?: Role;
  nextPhase?: Phase;
};

function turn(phase: Phase, role: Role, index: number): Turn {
  const host = role === "host";
  switch (phase) {
    case "ready": {
      const [heading, body] = guide[role][index];
      return { heading, body, button: host ? "가상 선수 신청 받기" : "선수로 참가 신청하기", nextPhase: "pending" };
    }
    case "pending":
      return host ? {
        heading: "신청 1건 · 초록별",
        body: "20대 · 초급 · 1명 신청. 이 선수를 확정하면 한 자리가 줄어요.",
        button: "참가 확정", nextPhase: "confirmed",
      } : {
        heading: "신청 완료 · 모집자 확인 대기",
        body: "아직 자리는 그대로예요. 모집자 화면에서 초록별 선수의 신청을 확인해 보세요.",
        button: "모집자로 신청 보기", nextRole: "host",
      };
    case "confirmed":
      return host ? {
        heading: "초록별 선수의 참가를 확정했어요",
        body: "빈자리가 2개에서 1개로 줄었어요. 선수에게는 어떤 안내가 보일까요?",
        button: "선수로 결과 확인", nextRole: "play",
      } : {
        heading: "참가가 확정됐어요",
        body: "실제 경기에서는 시작 전까지 내 활동에서 모집자 연락처를 볼 수 있어요. 취소하려면 모집자의 승인이 필요해요.",
        button: "참가 취소 요청", nextPhase: "cancelling",
      };
    case "cancelling":
      return host ? {
        heading: "초록별 선수가 취소를 요청했어요",
        body: "취소를 승인하면 한 자리가 다시 열리고 연락처 공유가 끝나요.",
        button: "참가 취소 승인", nextPhase: "cancelled",
      } : {
        heading: "취소 요청 완료 · 승인 대기",
        body: "아직 참가가 확정된 상태예요. 모집자가 취소를 승인해야 자리가 돌아와요.",
        button: "모집자로 취소 요청 보기", nextRole: "host",
      };
    case "cancelled":
      return {
        heading: "참가 취소 완료",
        body: "빈자리가 다시 2개가 됐어요. 취소된 선수에게는 더 이상 연락처가 보이지 않아요.",
        button: "처음부터 다시 체험하기", nextPhase: "ready",
      };
    case "withdrawn":
      return {
        heading: "신청을 철회했어요",
        body: "확정 전이라 모집자의 승인 없이 철회했어요. 빈자리는 그대로 2개예요.",
        button: "처음부터 다시 체험하기", nextPhase: "ready",
      };
  }
}

// One fictional player. Derive capacity from the phase so switching roles or
// asking to cancel can never consume or restore a second seat.
export default function TrialRound({ initial, closeLabel = "첫 화면으로 돌아가기" }: {
  initial: Role; closeLabel?: string;
}) {
  const [role, setRole] = useState(initial);
  const [phase, setPhase] = useState<Phase>("ready");
  const [index, setIndex] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  const occupied = phase === "confirmed" || phase === "cancelling";
  const done = phase === "cancelled" || phase === "withdrawn";
  const vacant = occupied ? 1 : 2;
  const current = turn(phase, role, index);

  function move(next: Phase, as = role) {
    setPhase(next);
    setRole(as);
    setIndex(0);
    // Keep the result in view when the old button disappears on short screens.
    panel.current?.focus({ preventScroll: true });
    panel.current?.scrollIntoView({ block: "nearest" });
  }

  function advance() {
    if (done) move("ready", initial);
    else move(current.nextPhase ?? phase, current.nextRole);
  }

  function showStep(next: number) {
    setIndex(next);
    panel.current?.scrollIntoView({ block: "nearest" });
  }

  return (
    <div className={styles.body}>
      <p className={styles.note}>가입이나 전송 없이 이 화면에서만 진행돼요. 나가거나 새로고침하면 체험이 초기화돼요.</p>
      <section aria-label="예시 경기 정보" className={styles.ticket}>
        <PitchArt />
        <div className={styles.summary}>
          <strong>20:00</strong>
          <span>{vacant}자리 남음</span>
        </div>
        <h3>영통 풋살파크 · 가상 경기</h3>
        <div className={styles.facts}>
          <span>실내 풋살 · 5대5 · 초급</span>
          <b>1인 10,000원</b>
        </div>
        <div className={styles.roster}>
          <span>확정 {10 - vacant} / 10명</span>
          <div aria-hidden="true">{Array.from({ length: 10 }, (_, i) => (
            <i key={i} data-player={i < 8 ? "team" : i === 8 && occupied ? "me" : "open"} />
          ))}</div>
        </div>
      </section>
      <div role="group" aria-label="체험 방식" className={styles.modes}>
        <button type="button" aria-pressed={role === "play"} onClick={() => { setRole("play"); setIndex(0); }}>
          <UserRound size={18} aria-hidden />참가
        </button>
        <button type="button" aria-pressed={role === "host"} onClick={() => { setRole("host"); setIndex(0); }}>
          <Megaphone size={18} aria-hidden />모집
        </button>
      </div>
      <div ref={panel} tabIndex={-1} className={styles.guide} aria-live="polite" aria-atomic="true">
        <div className={styles.progress}>
          {role === "play" ? "선수" : "모집자"} 화면
          {phase === "ready" ? <span>안내 {index + 1} / 3</span> : <span>{vacant}자리 남음</span>}
        </div>
        <h3>{current.heading}</h3>
        <p>{current.body}</p>
      </div>
      <button className={styles.primary} type="button" onClick={advance}>
        {current.button}
        {done ? <RotateCcw aria-hidden size={18} /> : role === "host" && (phase === "pending" || phase === "cancelling")
          ? <Check aria-hidden size={19} /> : <ArrowRight aria-hidden size={18} />}
      </button>
      {phase === "ready" && <div className={styles.actions}>
        <button type="button" disabled={index === 0} onClick={() => showStep(index - 1)}>
          <ArrowLeft size={16} aria-hidden />이전 단계
        </button>
        <button type="button" onClick={() => showStep((index + 1) % 3)}>
          {index === 2 ? <>처음부터<RotateCcw size={16} aria-hidden /></> : <>다음 단계<ArrowRight size={16} aria-hidden /></>}
        </button>
      </div>}
      {phase === "pending" && role === "play" && (
        <button type="button" className={styles.withdraw} onClick={() => move("withdrawn")}>신청 철회</button>
      )}
      <div className={styles.footer}>
        {!done && phase !== "ready" && <button type="button" onClick={() => move("ready", initial)}>
          <RotateCcw size={16} aria-hidden />다시 시작
        </button>}
        <SheetClose className={styles.exit}>{closeLabel}</SheetClose>
      </div>
    </div>
  );
}
