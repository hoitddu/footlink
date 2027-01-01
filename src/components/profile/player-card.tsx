"use client";

import { MapPin, Shirt } from "lucide-react";

import { FavoriteList } from "@/components/maps/favorite-venue";
import { DemoIdentitySwitcher } from "@/components/app/demo-identity-switcher";
import { getAgeBandLabel, getSkillLevelLabel, getSportLabel, REGION_OPTIONS } from "@/lib/constants";
import { useCurrentProfileState } from "@/lib/current-profile-context";
import { useDemoApp } from "@/lib/demo-state/provider";
import type { Profile } from "@/lib/types";

function PlayerCard({ player, loading }: { player?: Profile | null; loading?: boolean }) {
  const name = player?.nickname.trim();
  const initial = Array.from(name ?? "")[0];
  const attributes = player ? [
    ["선호 종목", player.preferred_sport ? getSportLabel(player.preferred_sport) : "미선택"],
    ["연령대", getAgeBandLabel(player.age)],
    ["실력", getSkillLevelLabel(player.skill_level)],
  ] : [];

  return (
    <section aria-label="선수 카드" className="relative isolate overflow-hidden rounded-[20px] bg-[#244ff1] p-5 text-white shadow-[0_9px_22px_-14px_#244ff1] sm:p-6">
      <svg aria-hidden="true" viewBox="0 0 380 218" preserveAspectRatio="xMaxYMin slice" className="pointer-events-none absolute inset-0 -z-10 h-full w-full">
        <path fill="#1734bd" d="M0 0h182L101 218H0z" opacity=".32" />
        <path fill="#2957dc" d="M314 0h66v218H214z" />
        <g transform="translate(312 72) rotate(23)" fill="none" stroke="white" strokeWidth="1.6" opacity=".22">
          <rect x="-88" y="-120" width="176" height="240" rx="1" />
          <path d="M-88 0H88M-51-120v40H51v-40M-26-120v15H26v-15M-51 120V80H51v40M-26 120v-15H26v15M-21 80a25 25 0 0 1 42 0M-21-80a25 25 0 0 0 42 0" />
          <circle r="26" />
          <circle r="3" fill="white" stroke="none" />
        </g>
        <path d="m350 0-15 33h-7l15-33zm14 0-15 33h-7l15-33z" fill="#c4fa35" />
      </svg>
      <div className="flex items-center gap-1.5 text-sm font-semibold">
        <MapPin aria-hidden size={16} strokeWidth={2.4} />
        {REGION_OPTIONS[0].label}
      </div>
      <div className="my-5 flex min-w-0 items-center gap-3.5">
        <span aria-hidden="true" className="relative grid h-[68px] w-[60px] shrink-0 place-items-center text-[29px] font-black text-[#101828]">
          <svg viewBox="0 0 60 68" className="absolute inset-0 -z-10 h-full w-full" fill="none">
            <path d="M30 0 59 8v24c0 16-13 27-29 35C14 59 1 48 1 32V8Z" fill="#c4fa35" />
            <path d="M30 5 54 12v20c0 13-10 22-24 29C16 54 6 45 6 32V12Z" stroke="#101828" strokeWidth="1.5" />
          </svg>
          <span className="mb-1">{initial || <Shirt size={26} />}</span>
        </span>
        <h2 className="min-w-0 break-all text-[27px] font-extrabold leading-tight tracking-tight sm:text-[30px]">
          {name || (loading ? "불러오는 중…" : "나의 선수 카드")}
        </h2>
      </div>
      {player ? (
        <dl className="grid grid-cols-3 divide-x divide-white/25 rounded-xl bg-[#102779]/35 py-3">
          {attributes.map(([label, value]) => (
            <div key={label} className="min-w-0 text-center">
              <dt className="text-[13px] font-medium text-white">{label}</dt>
              <dd className="mt-0.5 text-[17px] font-bold">{value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="border-t border-white/30 pt-3 text-sm leading-6">프로필을 저장하면 선수 정보가 여기에 표시돼요.</p>
      )}
    </section>
  );
}

function DemoPlayerCard() {
  const { currentProfile } = useDemoApp();
  return (
    <>
      <PlayerCard player={currentProfile} />
      <DemoIdentitySwitcher />
      <FavoriteList profileId={currentProfile?.id ?? null} />
    </>
  );
}

export function PlayerIdentity({ demo }: { demo: boolean }) {
  const { profile, ready } = useCurrentProfileState();
  return demo ? <DemoPlayerCard /> : (
    <>
      <PlayerCard player={profile} loading={!ready} />
      {ready && <FavoriteList profileId={profile?.id ?? null} />}
    </>
  );
}
