"use client";

import { useRef, useState, type FormEvent } from "react";
import { registerOperatorHost } from "@/app/actions/operator-host";
import { PlayerFields } from "@/components/profile/player-fields";
import { MemberConsent } from "@/components/profile/member-consent";
import { Button } from "@/components/ui/button";
import { CONSENT_VERSION } from "@/lib/current-profile-beta";
import { profileProblem } from "@/lib/group-entry";
import type { SkillLevel } from "@/lib/types";

export function OperatorHostForm({ owner }: { owner: string }) {
  const [nickname, setName] = useState("");
  const [age, setAge] = useState(0);
  const [skill, setSkill] = useState<SkillLevel | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current) return;
    const form = new FormData(event.currentTarget);
    const fields = {
      nickname: nickname.trim(), age, skill, adult: form.has("adult"), consent: form.has("consent"),
      sharing: form.has("sharing"), version: CONSENT_VERSION,
    };
    const problem = profileProblem(fields);
    if (problem) return setError(problem);
    lock.current = true;
    setBusy(true);
    setError("");
    const result = await registerOperatorHost(owner, fields).catch(() => "운영자 도구에서 등록 상태를 다시 확인해 주세요.");
    if (result === "joined") {
      window.location.replace("/create");
      return;
    }
    setError(result);
    setBusy(false);
    lock.current = false;
  }
  return (
    <form onSubmit={submit} onChange={() => setError("")}>
      <fieldset disabled={busy} className="min-w-0 space-y-5">
        <PlayerFields nickname={nickname} setNickname={setName} ageBand={age} setAgeBand={setAge}
          skillLevel={skill} setSkillLevel={setSkill} />
        <MemberConsent />
        {error && <p role="alert" className="font-bold text-[#923415]">{error}</p>}
        <Button className="w-full" size="lg" type="submit">{busy ? "등록 중…" : "모집자 프로필 등록하고 경기 만들기"}</Button>
      </fieldset>
    </form>
  );
}
