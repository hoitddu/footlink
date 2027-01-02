"use client";

import { useState } from "react";
import { Check, RotateCcw, SlidersHorizontal } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { SKILL_LEVELS, getSkillLevelLabel } from "@/lib/constants";
import { SLOT_ROLES, roleLabel } from "@/lib/recruitment";
import type { FeedContext } from "@/lib/types";
import styles from "./feed.module.css";

type Options = Pick<FeedContext, "skillLevel" | "setting" | "maxFee" | "onlyLastSpot" | "position">;
type Props = { value: Options; change: (updated: Options) => void; team: boolean; friends: boolean };
export const noOptions: Options = { skillLevel: undefined, setting: undefined, maxFee: undefined, onlyLastSpot: false, position: undefined };
const fees = [{ value: 0, label: "무료" }, { value: 10000, label: "1만원 이하" }, { value: 15000, label: "1.5만원 이하" }] as const;

export function optionLabels(value: Options) {
  return [
    value.skillLevel && getSkillLevelLabel(value.skillLevel),
    value.setting && (value.setting === "indoor" ? "실내" : "실외"),
    fees.find(fee => fee.value === value.maxFee)?.label,
    value.onlyLastSpot && "마지막 한 자리",
    value.position && roleLabel(value.position),
  ].filter(Boolean) as string[];
}

function FilterFields({ value, change, team, friends }: Props) {
  function toggle<K extends "skillLevel" | "maxFee" | "setting" | "position">(key: K, selected: Options[K]) {
    change({ ...value, [key]: value[key] === selected ? undefined : selected });
  }
  return (
    <div className={styles.fields}>
      <fieldset><legend>실력</legend>
        <div>{SKILL_LEVELS.map(level =>
          <button type="button" key={level} aria-pressed={value.skillLevel === level}
            onClick={() => toggle("skillLevel", level)}>{getSkillLevelLabel(level)}</button>)}</div>
      </fieldset>
      <fieldset><legend>경기장</legend>
        <div>{(["indoor", "outdoor"] as const).map(place =>
          <button type="button" key={place} aria-pressed={value.setting === place}
            onClick={() => toggle("setting", place)}>{place === "indoor" ? "실내" : "실외"}</button>)}</div>
      </fieldset>
      {!team && <>
        <fieldset><legend>모집 포지션</legend>
          <div>{SLOT_ROLES.map(role =>
            <button type="button" key={role} aria-pressed={value.position === role}
              onClick={() => toggle("position", role)}>{roleLabel(role)}</button>)}</div>
        </fieldset>
        <fieldset><legend>1인 참가비</legend>
          <div>{fees.map(fee =>
            <button type="button" key={fee.value} aria-pressed={value.maxFee === fee.value}
              onClick={() => toggle("maxFee", fee.value)}>{fee.label}</button>)}</div>
        </fieldset>
        {!friends && <button type="button" className={styles.finalSpot} aria-pressed={value.onlyLastSpot}
          onClick={() => change({ ...value, onlyLastSpot: !value.onlyLastSpot })}>
          <span>{value.onlyLastSpot && <Check size={15} strokeWidth={3} />}</span>마지막 한 자리만 보기
        </button>}
      </>}
    </div>
  );
}

export function DesktopFilters({ value, change, team, friends }: Props) {
  return (
    <aside className={styles.rail} aria-label="상세 필터">
      <div className={styles.filterHead}>
        <h2><SlidersHorizontal size={18}/>상세 필터</h2>
        <button type="button" onClick={() => change(noOptions)} disabled={!optionLabels(value).length}>
          <RotateCcw size={14}/>초기화
        </button>
      </div>
      <FilterFields value={value} change={change} team={team} friends={friends} />
    </aside>
  );
}

export function MobileFilters({ value, change, team, friends, count }: Props & { count: (options: Options) => number }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const active = optionLabels(value).length;
  return (
    <Sheet open={open} onOpenChange={(next) => { if (next) setDraft(value); setOpen(next); }}>
      <SheetTrigger aria-label={active ? "상세 필터 "+active+"개 적용" : "상세 필터"}
        className={styles.filterTrigger} data-active={active > 0}>
        <SlidersHorizontal size={16}/>필터{active > 0 && <b>{active}</b>}
      </SheetTrigger>
      <SheetContent>
        <SheetTitle className="text-[21px] font-extrabold tracking-tight">상세 필터</SheetTitle>
        <SheetDescription className="sr-only">원하는 조건을 선택하고 한 번 더 누르면 해제됩니다.</SheetDescription>
        <FilterFields value={draft} change={setDraft} team={team} friends={friends} />
        <div className={styles.applyFilters}>
          <Button variant="secondary" className="px-[14px]" onClick={() => setDraft(noOptions)}><RotateCcw size={15} className="mr-2"/>초기화</Button>
          <Button className="min-w-[120px] flex-1 px-[12px]" onClick={() => { change(draft); setOpen(false); }}>경기 {open ? count(draft) : 0}건 보기</Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
