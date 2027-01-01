"use client";
import { useRef, useState } from "react";
import { reportTrouble } from "@/app/actions/monitor";
import { getAppDataSource } from "@/lib/app-config";

// This is an explicit help request, separate from the optional automatic visitor counters.
export function ReportTrouble({ area }: { area: "join" | "account" | "screen" }) {
  const [state, setState] = useState<"ready" | "sending" | "sent" | "failed">("ready");
  const lock = useRef(false);
  if (getAppDataSource() !== "supabase") return null;
  async function send() {
    if (lock.current) return;
    lock.current = true;
    setState("sending");
    const ok = await reportTrouble(area).catch(() => false);
    setState(ok ? "sent" : "failed");
    lock.current = ok;
  }
  return <details className="mt-2 rounded-2xl bg-white px-4 text-left text-sm text-[#435573]">
    <summary className="min-h-11 cursor-pointer py-3 font-semibold">이 화면에서 문제가 생겼나요?</summary>
    <p>운영 화면에 이 단계의 불편 건수만 올려요. 답변이 필요하면 문의 이메일을 이용해 주세요. 비밀번호와 초대 링크는 보내지 마세요.</p>
    {state === "sent" ? <p className="py-3 font-bold" role="status">운영 화면에 접수됐어요.</p> :
      <button type="button" className="min-h-12 font-bold text-[#1946cc]" disabled={state==="sending"} onClick={send}>
        {state === "sending" ? "알리는 중…" : "불편 알리기"}
      </button>}
    {state === "failed" && <p role="alert" className="pb-3 text-[#923415]">접수를 확인할 수 없어요. 잠시 뒤 다시 시도해 주세요.</p>}
  </details>;
}
