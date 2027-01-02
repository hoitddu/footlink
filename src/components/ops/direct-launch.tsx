"use client";

import { useActionState } from "react";
import { directOpen } from "@/app/actions/direct-open";
import { DIRECT_CAPACITY } from "@/lib/beta-safety";
import { Button } from "@/components/ui/button";

export function DirectLaunch() {
  const [error, submit, pending] = useActionState(directOpen, "");
  return (
    <form action={submit} className="min-w-0 space-y-3 border-t border-[#e4e9f1] pt-4"
      onSubmit={event => {
        if (!window.confirm(`가입을 열까요? 경기 신청이나 모집을 시작할 때 카카오로 초대 코드 없이 가입할 수 있어요. 기존 회원과 초대 예약을 합해 최대 ${DIRECT_CAPACITY}명까지 받아요.`)) event.preventDefault();
      }}>
      <p>저장한 내용과 운영 조건을 다시 점검한 뒤 신규 가입을 열어요.</p>
      <input type="hidden" name="intent" value="open-100" />
      <Button disabled={pending} className="w-full" type="submit">
        {pending ? "다시 점검 중…" : "가입 열기"}
      </Button>
      {error && <p role="alert" className="rounded-xl bg-[#fff3df] p-3 text-[#743607]">{error}</p>}
    </form>
  );
}
