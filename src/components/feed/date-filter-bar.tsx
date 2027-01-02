"use client";

import { CalendarDays } from "lucide-react";
import { KST_DAY_MS, kstDateId, kstWeekday } from "@/lib/kst";
import styles from "./feed.module.css";

const weekdays = ["일", "월", "화", "수", "목", "금", "토"];

export function DateFilterBar({
  referenceNow, selected, onSelect, counts,
}: {
  referenceNow: number;
  selected?: string;
  counts: Map<string, number>;
  onSelect: (id?: string) => void;
}) {
  return (
    <div role="group" aria-label="경기 날짜" className={styles.dates}>
      <button type="button" className={styles.allDates} aria-pressed={!selected} onClick={() => onSelect()} aria-label="7일 전체" title="7일 전체 보기">
        <CalendarDays size={18} aria-hidden />7일
      </button>
      <div className={styles.days}>
        {Array.from({ length: 7 }, (_, offset) => {
          const timestamp = referenceNow + offset * KST_DAY_MS;
          const id = kstDateId(timestamp);
          const weekday = kstWeekday(timestamp);
          const count = counts.get(id) ?? 0;
          const day = Number(id.slice(-2));
          const month = Number(id.slice(5, 7));
          return (
            <button type="button" key={id} data-weekday={weekday}
              aria-label={`${month}월 ${day}일 ${weekdays[weekday]}요일${offset === 0 ? " 오늘" : ""} 모집 ${count}건`}
              aria-pressed={selected === id} onClick={() => onSelect(selected === id ? undefined : id)}>
              <span>{offset === 0 ? "오늘" : offset === 1 ? "내일" : weekdays[weekday]}</span>
              <strong>{day === 1 ? `${month}.1` : day}</strong>
              {count > 0 && <i aria-hidden />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
