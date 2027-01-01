"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { cancelParticipationConfirmationAction } from "@/app/actions/requests";
import { Button } from "@/components/ui/button";
import { shortDate } from "@/lib/beta-safety";
import type { Attendance } from "./records";

export function PendingCancellation({ row }: { row: Attendance & { cancellation_requested_at: string } }) {
  const router = useRouter();
  const [state, setState] = useState<"ready" | "pending" | "error" | "saved">("ready");
  async function approve() {
    setState("pending");
    try {
      const result = await cancelParticipationConfirmationAction(row.request_id);
      setState(result.ok ? "saved" : "error");
    } catch {
      setState("error");
    }
    router.refresh();
  }
  return (
    <form className="space-y-3 rounded-xl bg-[#fff3df] p-4 text-sm leading-6 text-[#743607]"
      onSubmit={(e) => { e.preventDefault(); if (state === "ready") void approve(); }}>
      <h3 className="text-base font-bold wrap-anywhere">{row.nickname} · 취소 요청 중</h3>
      <p>{shortDate(row.cancellation_requested_at)}에 요청했어요. 취소를 처리할 때까지 출석 집계에서 제외돼요.</p>
      {state === "saved" ? <p role="status">승인했어요. 정산 내역을 확인해 주세요.</p>
        : state === "error" ? (
          <p role="alert">처리 결과를 확인하지 못했어요. <a className="underline" href="/attendance">다시 확인하기</a></p>
        ) : (
          <>
            <label className="flex min-h-11 items-center gap-2">
              <input className="size-5 shrink-0 accent-[#244ff1]" type="checkbox" required disabled={state === "pending"} />
              시작한 경기의 취소를 승인합니다. 자리는 다시 열리지 않고 환불은 직접 처리해야 해요.
            </label>
            <Button className="w-full" type="submit" disabled={state === "pending"}>
              {state === "pending" ? "처리 중…" : "참가 취소 승인"}
            </Button>
          </>
        )}
    </form>
  );
}
