"use client";

import { useActionState } from "react";
import { directOpen } from "@/app/actions/direct-open";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

export function DirectLaunch({ blocked, missing }: { blocked: string; missing: string[] }) {
  const [error, submit, pending] = useActionState(directOpen,"");
  return (
    <section className="surface-card min-w-0 space-y-3 p-4 text-sm leading-6 sm:p-6">
      <h2 className="text-[19px] font-extrabold tracking-tight">바로 출시 · 최대 30명</h2>
      <p>5명·10명씩 나눠 모집하는 절차 없이 시작할 수 있어요. P01~P15, M01, S01, S02와 운영자 두 명은 필요해요.</p>
      <p className="rounded-xl bg-[#edf1ff] p-3 font-medium text-[#17389f]">
        첫 총무는 경기 없이도 초대할 수 있어요. 홍보 전에는 실제 경기와 대관 내역을 확인하고 초대 링크로 가입해 보세요.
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
              승인과 대응 인력을 확인했어요. 기존 회원을 포함해 최대 30명까지 초대를 엽니다.
            </label>
            <Button className="w-full" type="submit">{pending ? "확인 중…" : "바로 출시 승인하고 초대 열기"}</Button>
          </fieldset>
          {error && <p role="alert" className="rounded-xl bg-[#fff3df] p-3 text-[#743607]">{error}</p>}
        </form>
      )}
    </section>
  );
}
