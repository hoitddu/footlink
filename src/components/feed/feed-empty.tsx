import Link from "next/link";
import { Plus, RotateCcw } from "lucide-react";

export function FeedEmpty({ filtered, onClear, suggestion }: {
  filtered: boolean;
  onClear: () => void;
  suggestion?: { label: string; select: () => void };
}) {
  const button = "mt-6 inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-[#092e27] px-6 font-bold text-white hover:bg-[#105340]";
  return (
    <section className="surface-card flex flex-col items-center rounded-[20px] px-4 py-9 text-center">
      <svg viewBox="0 0 154 96" width="136" height="86" fill="none" aria-hidden="true">
        <g transform="translate(21 11) rotate(-7 55 33)">
          <rect width="112" height="69" rx="7" fill="#d9f1e5" stroke="#306f58" strokeWidth="2" />
          <path d="M28 1v67M84 1v67" stroke="#c6e9d9" strokeWidth="13" />
          <g stroke="#306f58" strokeWidth="1.6">
            <circle cx="56" cy="34.5" r="12" />
            <path d="M56 0v69M0 15h17v39H0m112-39H95v39h17" />
          </g>
          <circle cx="56" cy="34.5" r="2.5" fill="#306f58" />
        </g>
        <circle cx="118" cy="67" r="20" fill="#c5fb5c" stroke="#092e27" strokeWidth="2" />
        <path d="m118 59 8 6-3 9h-10l-3-9z" fill="#092e27" />
        <path d="m118 60V47m-7 19-12-4m26 4 12-4m-23 11-8 10m16-10 8 10" stroke="#092e27" strokeWidth="2" />
      </svg>
      <h2 className="mt-3 text-[19px] font-bold">{filtered ? "이 조건에 맞는 경기가 없어요" : "아직 모집 중인 경기가 없어요"}</h2>
      <p className="mt-2 text-[15px] text-[#50635d]">{filtered ? "다른 날짜와 종목도 함께 살펴보세요." : "경기가 잡혔다면 함께 뛸 용병을 구해 보세요."}</p>
      {suggestion && <button type="button" className={button} onClick={suggestion.select}>{suggestion.label}</button>}
      {filtered
        ? <button type="button" onClick={onClear} className={suggestion ? "mt-2 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold" : button}><RotateCcw size={17} />전체 경기 보기</button>
        : <Link href="/create" prefetch={false} className={button}><Plus size={19} />용병 모집하기</Link>}
    </section>
  );
}
