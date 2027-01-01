import { useEffect, useState } from "react";
import { getEnrollmentAction, getInviteWindowAction } from "@/app/actions/account";
import { isDemoDataSource } from "@/lib/app-config";
import { InviteGuide } from "@/components/entry/invite-guide";
import { TryMatch } from "@/components/entry/try-match";
import Link from "next/link";
import dynamic from "next/dynamic";
import { Plus, RotateCcw } from "lucide-react";
import { naverMapEnabled } from "@/lib/naver-map-sdk";

const AreaMap = dynamic(() => import("@/components/maps/naver-map").then(module => module.NaverMap), {
  loading: () => <p role="status" className="grid h-60 place-items-center text-sm text-muted">수원 지도를 불러오고 있어요.</p>,
});

function EmptyActions({ button }: { button: string }) {
  const [mode, setMode] = useState<"host" | "closed" | "invite" | "restricted" | "unknown">(
    isDemoDataSource() ? "host" : "unknown",
  );
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (isDemoDataSource()) return;
    let active = true;
    void getEnrollmentAction().then(async status => {
      if (!active) return;
      const next = status.suspended ? "restricted" : status.enrolled ? "host"
        : await getInviteWindowAction() ? "invite" : "closed";
      if (active) setMode(next);
    }).catch(() => { /* Keep the local trial available. */ });
    return () => { active = false; };
  }, []);
  if (mode === "restricted") return <Link href="/account" prefetch={false} className={button}>계정 상태 확인</Link>;
  return <>
    {mode === "closed" && <p className="mt-1 text-sm text-[#556277]">신규 초대를 준비하고 있어요.</p>}
    {mode === "host" && <Link href="/create" prefetch={false} className={button}><Plus size={19} />용병 모집하기</Link>}
    <button type="button" className={mode === "host" ? "mt-2 min-h-11 text-sm font-bold text-accent" : button}
      aria-haspopup="dialog" onClick={() => setOpen(true)}>예시 경기 둘러보기</button>
    <p className="mt-1 text-sm text-[#556277]">가상 경기에서 선수와 총무 역할을 바꿔 가며 체험해요.</p>
    {mode !== "host" && <div className="mt-1 text-sm font-bold text-accent [&_button]:min-h-11"><InviteGuide /></div>}
    <TryMatch open={open} onOpenChange={setOpen} initial="play" closeLabel="경기 목록으로 돌아가기" />
  </>;
}

export function FeedEmpty({ mapView, filtered, onClear, suggestion }: {
  mapView: boolean;
  filtered: boolean;
  onClear: () => void;
  suggestion?: { label: string; select: () => void };
}) {
  const button = "mt-6 inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-[#101828] px-6 font-bold text-white hover:bg-[#244ff1]";
  const showMap = mapView && naverMapEnabled;
  return (
    <section className={`surface-card flex flex-col items-center rounded-[20px] text-center ${showMap ? "p-3 pb-5 sm:p-4" : "px-4 py-9"}`}>
      {showMap ? (
        <AreaMap points={[]} label="수원 모집 경기 지도" className="h-[clamp(210px,36dvh,390px)]" />
      ) : <svg viewBox="0 0 154 96" width="136" height="86" fill="none" aria-hidden="true">
        <g transform="translate(21 11) rotate(-7 55 33)">
          <rect width="112" height="69" rx="7" fill="#e2e9fe" stroke="#244ff1" strokeWidth="2" />
          <path d="M28 1v67M84 1v67" stroke="#c3d1ff" strokeWidth="13" />
          <g stroke="#244ff1" strokeWidth="1.6">
            <circle cx="56" cy="34.5" r="12" />
            <path d="M56 0v69M0 15h17v39H0m112-39H95v39h17" />
          </g>
          <circle cx="56" cy="34.5" r="2.5" fill="#244ff1" />
        </g>
        <circle cx="118" cy="67" r="20" fill="#c4fa35" stroke="#101828" strokeWidth="2" />
        <path d="m118 59 8 6-3 9h-10l-3-9z" fill="#101828" />
        <path d="m118 60V47m-7 19-12-4m26 4 12-4m-23 11-8 10m16-10 8 10" stroke="#101828" strokeWidth="2" />
      </svg>}
      <h2 className="mt-3 text-[19px] font-bold">{filtered ? "이 조건에 맞는 경기가 없어요" : "아직 모집 중인 경기가 없어요"}</h2>
      <p className="mt-2 text-[15px] text-[#556277]">
        {filtered ? "다른 날짜와 종목도 함께 살펴보세요." : showMap
          ? "모집이 시작되면 지도에 경기장 위치가 표시돼요."
          : "앞으로 7일 동안 수원에 등록된 모집이 없어요."}
      </p>
      {suggestion && <button type="button" className={button} onClick={suggestion.select}>{suggestion.label}</button>}
      {filtered
        ? <button type="button" onClick={onClear} className={suggestion ? "mt-2 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold" : button}><RotateCcw size={17} />전체 경기 보기</button>
        : <EmptyActions button={button} />}
    </section>
  );
}
