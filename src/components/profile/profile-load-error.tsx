"use client";

import { ScreenHeader } from "@/components/app/screen-header";
import { Button } from "@/components/ui/button";

export function ProfileLoadError({ hideHeader = false }: { hideHeader?: boolean } = {}) {
  return (
    <>
      {!hideHeader && <ScreenHeader />}
      <section role="alert" className="surface-card mt-4 space-y-4 p-5 sm:p-6">
        <h2 className="text-[19px] font-extrabold tracking-tight">프로필을 불러오지 못했어요</h2>
        <p className="text-sm text-[#556277]">저장한 정보를 확인한 뒤 다시 진행해 주세요.</p>
        <Button type="button" onClick={() => window.location.reload()}>다시 불러오기</Button>
      </section>
    </>
  );
}
