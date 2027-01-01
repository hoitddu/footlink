"use client";

import { useActionState } from "react";
import { directOpen } from "@/app/actions/direct-open";
import { DIRECT_CAPACITY } from "@/lib/beta-safety";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

export function DirectLaunch({ blocked, missing }: { blocked: string; missing: string[] }) {
  const [error, submit, pending] = useActionState(directOpen,"");
  return (
    <section className="surface-card min-w-0 space-y-3 p-4 text-sm leading-6 sm:p-6">
      <h2 className="text-[19px] font-extrabold tracking-tight">바로 출시 · 최대 {DIRECT_CAPACITY}명</h2>
      <p>이메일 인증을 마친 운영자 1명이 필수 항목 18개를 확인한 뒤 단톡방 링크 하나로 초대할 수 있어요.</p>
      <p className="rounded-xl bg-[#edf1ff] p-3 font-medium text-[#17389f]">
        운영자와 별도로 경기를 등록할 총무가 필요해요. 첫 총무를 미리 초대하면 남은 자리만 단톡방에 배정할 수 있어요. 혼자 운영할 때는 자리를 비우기 전에 신규 초대를 중지하세요.
      </p>
      {missing.length > 0 && <p className="wrap-anywhere font-medium">남은 필수 확인 {missing.length}개 · {missing.join(" · ")}</p>}
      {blocked && <p className="rounded-xl bg-[#fff3df] p-3 text-[#743607]">{blocked}</p>}
      {!blocked && missing.length === 0 && (
        <form action={submit} className="min-w-0 space-y-3">
          <fieldset className="min-w-0 space-y-3" disabled={pending}>
            <label className="block space-y-2 font-bold">출시 승인 근거
              <Textarea name="evidence" required minLength={2} maxLength={200} placeholder="개인정보 없이 승인일과 확인 기록 번호를 적으세요." />
            </label>
            <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl bg-[#f4f6fa] px-3 py-2.5 font-medium">
              <input name="confirmed" type="checkbox" required className="size-5 shrink-0 accent-[#244ff1]" />
              신고 대응과 계정 복구 절차를 확인했어요. 기존 회원과 초대 예약을 합해 최대 {DIRECT_CAPACITY}명까지 받습니다.
            </label>
            <Button className="w-full" type="submit">{pending ? "확인 중…" : "바로 출시 승인하고 초대 열기"}</Button>
          </fieldset>
          {error && <p role="alert" className="rounded-xl bg-[#fff3df] p-3 text-[#743607]">{error}</p>}
        </form>
      )}
    </section>
  );
}
