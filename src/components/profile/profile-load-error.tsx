"use client";

import { ScreenHeader } from "@/components/app/screen-header";
import { Button } from "@/components/ui/button";

export function ProfileLoadError({ hideHeader = false }: { hideHeader?: boolean } = {}) {
  return (
    <>
      {!hideHeader && <ScreenHeader />}
      <section role="alert" className="surface-card mt-4 space-y-4 rounded-2xl p-5">
        <h2 className="text-lg font-bold">프로필을 불러오지 못했어요</h2>
        <p className="text-sm text-[#50635d]">저장한 정보를 확인한 뒤 다시 진행해 주세요.</p>
        <Button type="button" onClick={() => window.location.reload()}>다시 불러오기</Button>
      </section>
    </>
  );
}
