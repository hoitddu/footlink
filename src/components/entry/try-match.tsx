"use client";

import dynamic from "next/dynamic";
import { useRef } from "react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import styles from "./try-match.module.css";

// Keep the simulation out of the first screen's JavaScript. No app session,
// request actions or demo storage are needed to play a round.
const TrialRound = dynamic(() => import("./trial-round"), {
  ssr: false,
  loading: () => <p role="status" className="p-5">체험 경기를 준비하고 있어요.</p>,
});

export function TryMatch({ open, onOpenChange, initial, closeLabel }: {
  closeLabel?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial: "play" | "host";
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
          <SheetDescription className="sr-only">
            선수와 총무 역할을 바꿔 가며 한 경기의 신청과 확정, 취소를 체험하세요.
          </SheetDescription>
        </header>
        {open && <TrialRound initial={initial} closeLabel={closeLabel} />}
      </SheetContent>
    </Sheet>
  );
}
