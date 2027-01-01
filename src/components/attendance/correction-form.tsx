"use client";

import { useRef, useState } from "react";
import { disputeAttendance } from "@/app/(app-shell)/attendance/actions";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

export function CorrectionForm({ requestId }: { requestId: string }) {
  const saving = useRef(false);
  const [state, setState] = useState<"idle" | "sending" | "done" | "unknown">("idle");
  if (state === "done") return <p role="status">정정 요청을 접수했어요. 신고·문의 내역에서 답변을 확인하세요.</p>;
  return (
    <form className="space-y-2" onSubmit={async event => {
      event.preventDefault();
      if (saving.current) return;
      saving.current = true;
      const note = String(new FormData(event.currentTarget).get("note") ?? "");
      setState("sending");
      try {
        setState(await disputeAttendance(requestId, note) ? "done" : "unknown");
      } catch {
        setState("unknown");
      } finally {
        saving.current = false;
      }
    }}>
      <label className="block">실제 참석 내역을 알려 주세요. 이름과 연락처, 링크는 제외하세요.
        <Textarea name="note" minLength={2} maxLength={500} required />
      </label>
      <Button type="submit" disabled={state === "sending"}>출석 정정 요청</Button>
      {state === "unknown" && <p role="alert">요청을 확인하지 못했어요. 접수 내역과 입력 내용을 먼저 확인하세요.</p>}
    </form>
  );
}
