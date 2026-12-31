"use client";

import { Check, Users } from "lucide-react";
import { getAppDataSource } from "@/lib/app-config";
import { useDemoApp } from "@/lib/demo-state/provider";

function DemoIdentitySwitcherBody() {
  const { state, actions } = useDemoApp();
  return (
    <section className="surface-card p-4">
      <h2 className="flex items-center gap-2 font-bold"><Users size={18} />예시 선수 전환</h2>
      <div className="mt-3 grid grid-cols-2 gap-2">
        {state.profiles.map((profile) => {
          const active = profile.id === state.currentProfileId;
          return <button key={profile.id} type="button" aria-pressed={active}
            className="relative flex min-h-14 flex-col items-start rounded-xl border border-[#e0e5ef] p-3 text-left hover:border-[#738dec] aria-pressed:border-[#244ff1] aria-pressed:bg-[#eff3ff] aria-pressed:text-[#1942cc]"
            onClick={() => actions.switchProfile(profile.id)}>
            <span className="text-[15px] font-bold">{profile.nickname}</span>
            <span className="mt-0.5 text-xs font-semibold text-[#556277]">{profile.role === "captain" ? "모집자" : "참가자"}</span>
            {active && <Check className="absolute right-2 bottom-3" size={17} strokeWidth={3} />}
          </button>;
        })}
      </div>
    </section>
  );
}

export function DemoIdentitySwitcher() {
  return getAppDataSource() === "demo" ? <DemoIdentitySwitcherBody /> : null;
}
