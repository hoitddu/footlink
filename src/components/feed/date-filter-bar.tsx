"use client";

import { CalendarDays } from "lucide-react";
import { cn } from "@/lib/utils";
import { KST_DAY_MS, kstDateId, kstWeekday } from "@/lib/kst";

const weekdays = ["일", "월", "화", "수", "목", "금", "토"];

export function DateFilterBar({
  referenceNow, selected, onSelect, counts,
}: {
  referenceNow: number;
  selected?: string;
  counts: Map<string, number>;
  onSelect: (id?: string) => void;
}) {
  const style = "flex min-h-[64px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-2xl text-[13px] font-semibold transition active:scale-95 aria-pressed:bg-[#092e27] aria-pressed:text-white focus-visible:-outline-offset-2";

  return (
    <div role="group" aria-label="경기 날짜" className="grid grid-cols-8 gap-0.5">
      <button type="button" className={style} aria-pressed={!selected} onClick={() => onSelect()} aria-label="7일 전체">
        <CalendarDays size={18} className="mb-0.5" /> 전체
      </button>
      {Array.from({ length: 7 }, (_, offset) => {
        const timestamp = referenceNow + offset * KST_DAY_MS;
        const id = kstDateId(timestamp);
        const weekday = kstWeekday(timestamp);
        const count = counts.get(id) ?? 0;
        const day = Number(id.slice(-2));
        const month = Number(id.slice(5, 7));
        return (
          <button
            type="button"
            key={id}
            aria-label={`${month}월 ${day}일 ${weekdays[weekday]}요일${offset === 0 ? " 오늘" : ""} 모집 ${count}건`}
            aria-pressed={selected === id}
            onClick={() => onSelect(id)}
            className={cn(style, "relative", weekday === 0 ? "text-[#b74433]" : weekday === 6 ? "text-[#276093]" : "text-[#445951]")}
          >
            <span>{offset === 0 ? "오늘" : weekdays[weekday]}</span>
            <span className="text-[16px] font-extrabold tabular-nums">{day === 1 ? `${month}.1` : day}</span>
            {count > 0 && <span aria-hidden="true" className={cn("absolute bottom-1 size-1.5 rounded-full", selected === id ? "bg-[#c5fb5c]" : "bg-[#208451]")} />}
          </button>
        );
      })}
    </div>
  );
}
