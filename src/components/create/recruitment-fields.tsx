import { Minus, Plus } from "lucide-react";

import { ChoiceButton } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ListingTemplate } from "@/lib/listing-template";
import { MAX_LISTING_FEE } from "@/lib/listing-validation";
import { roleLabel, SLOT_ROLES } from "@/lib/recruitment";
import type { MatchPosition, PositionSlots, SlotRole, SportType } from "@/lib/types";
import { formatFee } from "@/lib/utils";

type Audience = "players" | "team" | "both";
type Draft = {
  audience: Audience;
  count: number;
  byPosition: boolean;
  slots: PositionSlots;
  legacyTargets: MatchPosition[];
  personalFee: string;
  teamFee: string;
};

export function initialRecruitment(template?: ListingTemplate): Draft {
  return {
    audience: template?.teamFee == null ? "players" : template.slots ? "both" : "team",
    count: template?.slots || 1,
    byPosition: Boolean(template && Object.keys(template.positionSlots).length),
    slots: template?.positionSlots ?? {},
    legacyTargets: template?.positions ?? [],
    personalFee: String(template?.fee ?? 10000),
    teamFee: template?.teamFee == null ? "" : String(template.teamFee),
  };
}

function parseFee(value: string) {
  const clean = value.trim().normalize("NFKC");
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(clean)) return NaN;
  const amount = Number(clean.replaceAll(",", ""));
  return amount <= MAX_LISTING_FEE ? amount : NaN;
}

function slotCount(slots: PositionSlots) {
  return Object.values(slots).reduce((sum, count) => sum + count, 0);
}

// One source of truth for the form, the confirmation sheet and the saved listing.
// Changing the audience hides the unused side without charging or reserving it.
export function recruitmentInput(draft: Draft) {
  const personal = draft.audience !== "team";
  const team = draft.audience !== "players";
  const slots = personal && draft.byPosition ? draft.slots : {};
  const count = !personal ? 0 : draft.byPosition ? slotCount(slots) : draft.count;
  const targets = draft.byPosition
    ? SLOT_ROLES.filter((role): role is MatchPosition => role !== "field" && Boolean(slots[role]))
    : draft.legacyTargets;
  return {
    fee: personal ? parseFee(draft.personalFee) : 0,
    team_fee: team ? parseFee(draft.teamFee) : null,
    team_remaining: team,
    total_slots: count,
    remaining_slots: count,
    position_slots: slots,
    position_remaining: { ...slots },
    position_targets: personal ? targets : [],
  };
}

function CountField({ label, value, min, max, onChange }: {
  label: string; value: number; min: number; max: number; onChange: (value: number) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-1.5">
      <span className="text-[15px] font-bold">{label}</span>
      <div className="flex w-[min(100%,12rem)] min-w-0 items-center gap-[4px] rounded-2xl bg-[#f4f6fa] p-[4px]">
        <button type="button" aria-label={label + " 줄이기"} disabled={value <= min} onClick={() => onChange(value - 1)}
          className="grid size-[44px] shrink-0 place-items-center rounded-xl border border-[#dce2ec] bg-white disabled:opacity-40">
          <Minus aria-hidden className="size-4" />
        </button>
        <output aria-label={label} className="min-w-0 flex-1 text-center font-bold wrap-anywhere tabular-nums">
          {value}명
        </output>
        <button type="button" aria-label={label + " 늘리기"} disabled={value >= max} onClick={() => onChange(value + 1)}
          className="grid size-[44px] shrink-0 place-items-center rounded-xl bg-[#244ff1] text-white disabled:opacity-40">
          <Plus aria-hidden className="size-4" />
        </button>
      </div>
    </div>
  );
}

type FieldProps = { draft: Draft; update: (patch: Partial<Draft>) => void };

export function RecruitmentFields({ draft, update, sport }: FieldProps & { sport: SportType }) {
  const roles = SLOT_ROLES.filter(role => role === "goalkeeper" || (sport === "futsal" ? role === "field" : role !== "field"));
  const total = slotCount(draft.slots);
  const audiences = [["players", "개인만"], ["team", "상대팀만"], ["both", "둘 다"]] as const;
  function setSlots(role: SlotRole, count: number) {
    const slots = { ...draft.slots };
    if (count) slots[role] = count;
    else delete slots[role];
    update({ slots });
  }
  return (
    <>
      <fieldset>
        <legend className="mb-2 text-sm font-bold">모집 대상</legend>
        <div className="grid grid-cols-3 gap-1.5">
          {audiences.map(([value, label]) => (
            <ChoiceButton key={value} selected={draft.audience === value} onClick={() => update({ audience: value })}>
              {label}
            </ChoiceButton>
          ))}
        </div>
        {draft.audience !== "players" && (
          <p className="mt-2 text-sm leading-5 text-[#556277]">
            {draft.audience === "team" ? "상대팀 1팀을 모집해요." : "개인과 상대팀 1팀의 신청을 따로 받아요."} 팀 대표 한 명이 신청하면 돼요.
          </p>
        )}
      </fieldset>
      {draft.audience !== "team" && (
        <fieldset className="min-w-0 space-y-3">
          <legend className="mb-2 text-sm font-bold">개인 모집 인원</legend>
          <div className="grid grid-cols-2 gap-1.5">
            <ChoiceButton selected={!draft.byPosition && !draft.legacyTargets.length}
              onClick={() => update({ byPosition: false, legacyTargets: [], count: draft.byPosition && total ? total : draft.count })}>
              포지션 무관
            </ChoiceButton>
            <ChoiceButton selected={draft.byPosition} onClick={() => update({ byPosition: true, legacyTargets: [] })}>
              포지션별 모집
            </ChoiceButton>
          </div>
          {draft.byPosition ? (
            <>
              {roles.map(role => {
                const value = draft.slots[role] ?? 0;
                return <CountField key={role} label={roleLabel(role)} value={value} min={0} max={9 - total + value}
                  onChange={count => setSlots(role, count)} />;
              })}
              <p aria-live="polite" className="text-sm font-bold text-[#2047d8]">
                {total ? `개인 총 ${total}명 · 최대 9명` : "모집할 포지션별로 인원을 추가하세요. 최대 9명이에요."}
              </p>
            </>
          ) : (
            <>
              {draft.legacyTargets.length > 0 && (
                <p className="text-sm text-[#556277]">이전 글의 희망 포지션 · {draft.legacyTargets.map(roleLabel).join(" · ")}</p>
              )}
              <CountField label="모집 인원" value={draft.count} min={1} max={9}
                onChange={count => update({ count })} />
            </>
          )}
        </fieldset>
      )}
    </>
  );
}

function FeeField({ label, value, onChange }: { label: string; value: string; onChange: (s: string) => void }) {
  const amount = parseFee(value);
  const valid = Number.isFinite(amount);
  const adjust = (by: number) => onChange(String(Math.max(0, (valid ? amount : 0) + by)));
  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="mb-2 text-[15px] font-bold">{label}</legend>
      <div className="flex flex-wrap items-center gap-2">
        <ChoiceButton className="min-h-[48px] min-w-[56px]" selected={amount === 0} onClick={() => onChange("0")}>
          무료
        </ChoiceButton>
        <div className="flex min-w-0 flex-[1_1_190px] items-center gap-1 rounded-xl bg-[#f4f6fa] p-1">
          <button type="button" className="grid size-[44px] shrink-0 place-items-center rounded-xl border border-[#dce2ec] bg-white disabled:opacity-40"
            aria-label={label + " 줄이기"} disabled={!valid || amount === 0} onClick={() => adjust(-1000)}>
            <Minus aria-hidden className="size-4" />
          </button>
          <Input aria-label={label + " 직접 입력"} inputMode="numeric" autoComplete="off"
            value={value} placeholder="금액" aria-invalid={!valid} onFocus={event => event.target.select()}
            onChange={event => onChange(event.target.value)}
            className="h-[44px] min-w-0 flex-1 px-1 text-center text-[16px] font-bold tabular-nums" />
          <span className="text-[14px] font-bold">원</span>
          <button type="button" className="grid size-[44px] shrink-0 place-items-center rounded-xl bg-[#244ff1] text-white disabled:opacity-40"
            aria-label={label + " 늘리기"} disabled={valid && amount + 1000 > MAX_LISTING_FEE} onClick={() => adjust(1000)}>
            <Plus aria-hidden className="size-4" />
          </button>
        </div>
      </div>
      <p className="text-sm leading-5 text-[#556277]">
        {valid ? (amount === 0 ? "무료" : formatFee(amount)) + " · 버튼으로 1,000원씩 조절할 수 있어요."
          : !value ? "무료를 선택하거나 금액을 직접 입력하세요." : "금액을 확인해 주세요. 원 단위 숫자로 입력할 수 있어요."}
      </p>
    </fieldset>
  );
}

export function FeeFields({ draft, update }: FieldProps) {
  return (
    <div className="space-y-4 border-b border-[#e4e8f0] pb-4">
      {draft.audience !== "team" && <FeeField label="1인 참가비" value={draft.personalFee} onChange={personalFee => update({ personalFee })} />}
      {draft.audience !== "players" && <FeeField label="상대팀 참가비 (1팀)" value={draft.teamFee} onChange={teamFee => update({ teamFee })} />}
    </div>
  );
}
