"use client";

import { useActionState } from "react";
import { reviewVenueAction } from "@/app/actions/matches";
import { Button } from "@/components/ui/button";

export function ReviewBooking({ id, version, verified, onVerified }: {
  id: string; version: number; verified: boolean; onVerified?: () => void;
}) {
  const [message, submit, pending] = useActionState(async (_: string, form: FormData) => {
    if (form.get("confirmed") !== "on" || !navigator.onLine) return "연결 상태와 확인 항목을 다시 확인해 주세요.";
    try {
      if (await reviewVenueAction(id, version, !verified)) {
        if (!verified) onVerified?.();
        return "";
      }
    } catch { /* Re-read the server state instead of assuming a change. */ }
    return "대조 상태를 저장했는지 확인할 수 없어요. 담당자 권한과 최신 모집 내용을 확인해 주세요.";
  }, "");
  return <form action={submit}>
    <label className="flex min-h-12 items-center gap-2">
      <input type="checkbox" name="confirmed" required disabled={pending} />
      {verified ? "대조 표시 해제를 확인했습니다." : "구장, 날짜, 시작·종료 시각과 예약자를 대조했습니다."}
    </label>
    <Button type="submit" className={onVerified ? "mt-2 w-full" : undefined} disabled={pending}>
      {pending ? "처리 중…" : verified ? "대조 표시 해제" : onVerified ? "내 경기 대관 확인" : "대조 완료"}
    </Button>
    {message && <p role="alert">{message}</p>}
  </form>;
}
