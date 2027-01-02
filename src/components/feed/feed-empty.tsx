import { useEffect, useState } from "react";
import { getEnrollmentAction } from "@/app/actions/account";
import { isDemoDataSource } from "@/lib/app-config";
import { TryMatch } from "@/components/entry/try-match";
import Link from "next/link";
import dynamic from "next/dynamic";
import { Plus, RotateCcw } from "lucide-react";
import { getRegionLabel } from "@/lib/constants";
import { naverMapEnabled } from "@/lib/naver-map-sdk";
import styles from "./feed.module.css";

const AreaMap = dynamic(() => import("@/components/maps/naver-map").then(module => module.NaverMap), {
  loading: () => <p role="status" className="grid h-60 place-items-center text-sm text-muted">지도를 불러오고 있어요.</p>,
});

function EmptyActions({ button }: { button: string }) {
  const [mode, setMode] = useState<"host" | "restricted" | "unknown">(
    isDemoDataSource() ? "host" : "unknown",
  );
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (isDemoDataSource()) return;
    let active = true;
    void getEnrollmentAction().then(status => {
      if (active) setMode(status.suspended ? "restricted" : "host");
    }).catch(() => { /* Keep the local trial available. */ });
    return () => { active = false; };
  }, []);
  if (mode === "restricted") return <Link href="/account" prefetch={false} className={button}>계정 상태 확인</Link>;
  return <>
    {mode === "host" && <Link href="/create" prefetch={false} className={button}><Plus size={19} />용병 모집하기</Link>}
    <button type="button" className={mode === "host" ? "mt-2 min-h-11 text-sm font-bold text-accent" : button}
      aria-haspopup="dialog" onClick={() => setOpen(true)}>예시 경기 둘러보기</button>
    <p className="mt-1 text-sm text-muted">가상 경기에서 신청과 모집을 모두 체험해 보세요.</p>
    <TryMatch open={open} onOpenChange={setOpen} initial="play" closeLabel="경기 목록으로 돌아가기" />
  </>;
}

export function FeedEmpty({ mapView, filtered, onClear, suggestion, regionSlug }: {
  regionSlug?: string;
  mapView: boolean;
  filtered: boolean;
  onClear: () => void;
  suggestion?: { label: string; select: () => void };
}) {
  const button = "mt-5 inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-accent px-6 font-bold text-white hover:bg-foreground";
  const showMap = mapView && naverMapEnabled;
  return (
    <section className={`flex flex-col items-center text-center ${showMap ? "pb-5" : "py-7"}`}>
      {showMap ? (
        <AreaMap key={regionSlug} points={[]} regionSlug={regionSlug} label={`${getRegionLabel(regionSlug ?? "suwon")} 모집 경기 지도`} className="h-[clamp(210px,36dvh,390px)]" />
      ) : <span aria-hidden className={styles.emptyMark} />}
      <h2 className="mt-3 text-[19px] font-bold">{filtered ? "이 조건에 맞는 경기가 없어요" : "아직 모집 중인 경기가 없어요"}</h2>
      <p className="mt-2 text-[15px] text-muted">
        {filtered ? "지역이나 날짜, 모집 유형을 바꿔 보세요." : showMap
          ? "모집이 시작되면 지도에 경기장 위치가 표시돼요."
          : "앞으로 7일 동안 등록된 모집이 없어요."}
      </p>
      {suggestion && <button type="button" className={button} onClick={suggestion.select}>{suggestion.label}</button>}
      {filtered
        ? <button type="button" onClick={onClear} className={suggestion ? "mt-2 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold" : button}><RotateCcw size={17} />전체 경기 보기</button>
        : <EmptyActions button={button} />}
    </section>
  );
}
