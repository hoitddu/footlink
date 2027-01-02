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
    <section aria-label="선수 카드" className="fl-motion-hero rounded-[20px] p-5 sm:p-6">
      <div className="flex items-center gap-1.5 text-sm font-semibold">
        <MapPin aria-hidden size={16} strokeWidth={2.4} />
        {REGION_OPTIONS.find(region => player?.preferred_regions.includes(region.label))?.label ?? "경기 남부"}
      </div>
      <div className="my-5 flex min-w-0 items-center gap-3.5">
        <span aria-hidden="true" className="grid size-14 shrink-0 place-items-center rounded-full bg-[var(--volt)] text-2xl font-black text-foreground">
          {initial || <Shirt size={26} />}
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
