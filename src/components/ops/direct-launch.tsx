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
        if (!window.confirm("신규 초대를 열까요? 단톡방 링크는 연 뒤에 직접 만들어 공유할 수 있어요.")) event.preventDefault();
      }}>
      <p>기존 회원과 예약을 합해 최대 {DIRECT_CAPACITY}명까지 받아요. 경기를 등록할 모집자도 정원에 포함돼요.</p>
      <input type="hidden" name="intent" value="open-100" />
      <Button disabled={pending} className="w-full" type="submit">
        {pending ? "다시 점검 중…" : "100명 초대 열기"}
      </Button>
      {error && <p role="alert" className="rounded-xl bg-[#fff3df] p-3 text-[#743607]">{error}</p>}
    </form>
  );
}
