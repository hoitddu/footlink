"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { registerMember } from "@/app/actions/open-signup";
import { MemberConsent } from "@/components/profile/member-consent";
import { PlayerFields } from "@/components/profile/player-fields";
import { Button } from "@/components/ui/button";
import { CONSENT_VERSION } from "@/lib/current-profile-beta";
import { profileProblem } from "@/lib/group-entry";
import { finishWithReview } from "@/lib/invite-session";
import { signupFailures, signupReturn } from "@/lib/open-signup";
import type { SkillLevel } from "@/lib/types";

function finish(path: string) {
  const href = signupReturn(path);
  finishWithReview(href, href.startsWith("/match/") ? href.slice(7) : undefined);
}

export function MemberReturn({ path }: { path: string }) {
  useEffect(() => { finish(path); }, [path]);
  return <p role="status">이미 가입한 회원이에요. 원래 화면으로 돌아가고 있어요.</p>;
}

export function OpenSignup({ owner, path }: { owner: string; path: string }) {
  const [nickname, setNickname] = useState("");
  const [age, setAge] = useState(0);
  const [skill, setSkill] = useState<SkillLevel | null>(null);
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current) return;
    const form = new FormData(event.currentTarget);
    const fields = {
      nickname: nickname.trim(), age, skill, version: CONSENT_VERSION,
      adult: form.has("adult"), consent: form.has("consent"), sharing: form.has("sharing"),
    };
    const problem = profileProblem(fields);
    if (problem) { setError(problem); return; }
    lock.current = true;
    setBusy(true);
    setError("");
    const result = await registerMember(owner, fields).catch(() => "unavailable" as const);
    if (result === "joined" || result === "member") { finish(path); return; }
    lock.current = false;
    setBusy(false);
    if (["limited", "consent", "unavailable"].includes(result)) setError(signupFailures[result]);
    else setBlocked(signupFailures[result]);
  }

  if (blocked) return <p role="alert">{blocked}</p>;
  return <form onSubmit={submit} className="space-y-5" onChange={() => setError("")}>
    <div>
      <h2 className="text-xl font-extrabold">어떤 선수인가요?</h2>
      <p className="mt-1 text-[#495871]">신청할 때 모집자가 볼 정보예요. 가입 후 직접 모집도 할 수 있어요.</p>
    </div>
    <PlayerFields nickname={nickname} setNickname={setNickname} ageBand={age} setAgeBand={setAge} skillLevel={skill} setSkillLevel={setSkill} />
    <MemberConsent />
    {error && <p role="alert" className="rounded-xl bg-[#fff0e9] p-3 text-[#923415]">{error}</p>}
    <Button className="w-full" size="lg" disabled={busy}>{busy ? "가입 확인 중…" : path.startsWith("/match/") ? "가입하고 참여 내용 확인" : path === "/create" ? "가입하고 경기 등록하기" : path === "/home" ? "가입하고 경기 찾기" : "가입하고 돌아가기"}</Button>
  </form>;
}
