"use client";

import { useRef, useState } from "react";
import { Button, ChoiceButton } from "@/components/ui/button";
import { trackBeta } from "@/lib/beta-events";

const applicantReasons = [
  ["time", "시간"], ["distance", "거리"], ["fee", "참가비"], ["level", "실력 차이"], ["trust", "신뢰"],
  ["longer", "다음 주 이후 경기"], ["group", "동반 신청"],
] as const;
const hostReasons = [["delay", "늦은 응답"], ["absence", "무단 불참"]] as const;

export function MatchFeedback({ demo, host = false }: { demo: boolean; host?: boolean }) {
  const [choice, setChoice] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const submitted = useRef(false);
  async function send() {
    if (submitted.current || !choice) return;
    submitted.current = true;
    setState("sending");
    try {
      if (demo || await trackBeta("feedback", undefined, choice)) {
        setState("sent");
        return;
      }
    } catch {
      // A failed submission is recoverable without losing the selected reason.
    }
    submitted.current = false;
    setState("error");
  }
  if (state === "sent") {
    return <p role="status" className="mt-4 text-sm text-[#556277]">
      {demo ? "미리보기에서는 의견이 전송되지 않아요." : "의견을 남겨 주셔서 감사합니다."}
    </p>;
  }
  return (
    <details className="mt-4 rounded-2xl bg-[#edf1f8] px-4 text-sm text-[#273755]">
      <summary className="min-h-11 cursor-pointer py-3 font-bold">
        {host ? "모집할 때 가장 아쉬웠던 점은요?" : "신청을 망설인 가장 큰 이유는요?"}
      </summary>
      <div className="flex flex-wrap gap-2 pb-4" role="group" aria-label="이유 한 가지 선택">
        {(host ? hostReasons : applicantReasons).map(([value, label]) => (
          <ChoiceButton className="px-3 text-sm" key={value} selected={choice === value}
            disabled={state === "sending"} onClick={() => { setChoice(value); setState("idle"); }}>
            {label}
          </ChoiceButton>
        ))}
        {state === "error" && (
          <p role="alert" className="text-sm text-red-800">
            의견을 보내지 못했어요. 초대받은 계정으로 로그인했는지 확인한 뒤 다시 시도해 주세요.
          </p>
        )}
        <Button size="sm" className="w-full" disabled={!choice || state === "sending"} onClick={send}>
          {state === "sending" ? "보내는 중" : "의견 보내기"}
        </Button>
      </div>
    </details>
  );
}
