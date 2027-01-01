"use client";

import { useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Megaphone, RotateCcw, UserRound } from "lucide-react";
import { PitchArt } from "@/components/match/pitch-art";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import styles from "./try-match.module.css";

type Mode = "play" | "host";

const steps = {
  play: [
    ["경기 조건 확인하기", "저녁 8시에 열리는 초급 경기예요. 구장 위치와 참가비, 취소 조건을 확인해요."],
    ["한 명씩 참가 요청하기", "모집자에게 내 닉네임, 연령대, 실력이 보여요. 요청만으로 자리가 확정되지는 않아요."],
    ["참가 확정 확인하기", "모집자가 수락하면 참가가 확정되고 연락처가 열려요. 경기 시작 전에 내 활동에서 결과와 구장 안내를 확인해요."],
  ],
  host: [
    ["구장과 시간 정하기", "영통 풋살파크 실내 코트를 예약한 뒤, 경기 시작 시간과 진행 시간을 정해요."],
    ["부족한 인원 모집하기", "5대5 경기에 두 명이 더 필요해요. 1인 참가비 10,000원과 취소 조건을 적어 모집 글을 올려요."],
    ["참가자 확정하기", "신청 명단을 보고 참가를 확정해요. 확정된 선수만 경기 시작 전까지 연락처를 볼 수 있어요. 경기 후에는 출석을 기록해요."],
  ],
};

function Walkthrough({ initial, closeLabel = "첫 화면으로 돌아가기" }: { initial: Mode; closeLabel?: string }) {
  const [mode, setMode] = useState(initial);
  const [index, setIndex] = useState(0);
  const step = useRef<HTMLDivElement>(null);
  const guide = steps[mode];
  const [heading, description] = guide[index];
  const last = index === guide.length - 1;

  function showStep(next: number) {
    setIndex(next);
    // A short viewport may show only the navigation, below the new instructions.
    const panel = step.current;
    if (panel && panel.parentElement && panel.getBoundingClientRect().top < panel.parentElement.getBoundingClientRect().top) {
      panel.focus({ preventScroll: true });
      panel.scrollIntoView({ block: "start" });
    }
  }

  function switchMode(next: Mode) {
    if (next === mode) return;
    setMode(next);
    setIndex(0);
  }

  return (
    <div className={styles.body}>
      <SheetDescription className={styles.note}>
        실제로 참가 신청이나 모집 글 등록이 되지 않아요.
      </SheetDescription>
      <section aria-label="예시 경기 정보" className={styles.ticket}>
        <PitchArt />
        <div className={styles.summary}>
          <strong>20:00</strong>
          <span>2자리 남음</span>
        </div>
        <h3>영통 풋살파크</h3>
        <div className={styles.facts}>
          <span>실내 풋살 · 5대5 · 초급</span>
          <b>1인 10,000원</b>
        </div>
      </section>
      <div role="group" aria-label="체험 방식" className={styles.modes}>
        <button type="button" aria-pressed={mode === "play"} onClick={() => switchMode("play")}>
          <UserRound size={18} aria-hidden />참가
        </button>
        <button type="button" aria-pressed={mode === "host"} onClick={() => switchMode("host")}>
          <Megaphone size={18} aria-hidden />모집
        </button>
      </div>
      <div ref={step} tabIndex={-1} className={styles.guide} aria-live="polite" aria-atomic="true">
        <div className={styles.progress}>
          {mode === "play" ? "참가" : "모집"} {index + 1} / {guide.length}
          <span aria-hidden>
            {guide.map(([title], i) => <i key={title} data-active={i <= index} />)}
          </span>
        </div>
        <h3>{heading}</h3>
        <p>{description}</p>
      </div>
      <div className={styles.actions}>
        <button type="button" disabled={index === 0} onClick={() => showStep(index - 1)}>
          <ArrowLeft size={18} aria-hidden />이전 단계
        </button>
        <button type="button" onClick={() => showStep(last ? 0 : index + 1)}>
          {last ? <>처음부터<RotateCcw size={18} aria-hidden /></> : <>다음 단계<ArrowRight size={18} aria-hidden /></>}
        </button>
      </div>
      <SheetClose className={styles.exit}>{closeLabel}</SheetClose>
    </div>
  );
}

export function TryMatch({ open, onOpenChange, initial, closeLabel }: {
  closeLabel?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial: Mode;
}) {
  const opener = useRef<HTMLElement | null>(null);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        className={styles.sheet}
        onOpenAutoFocus={() => {
          opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        }}
        onCloseAutoFocus={(event) => {
          if (opener.current?.isConnected) {
            event.preventDefault();
            opener.current.focus({ preventScroll: true });
          }
        }}
      >
        <header className={styles.header}>
          <span>체험용</span>
          <SheetTitle>예시 경기<span> 둘러보기</span></SheetTitle>
        </header>
        <Walkthrough key={initial} initial={initial} closeLabel={closeLabel} />
      </SheetContent>
    </Sheet>
  );
}
