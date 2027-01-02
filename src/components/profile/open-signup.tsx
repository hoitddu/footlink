"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { SocialLogin } from "@/components/profile/social-login";
import { type ActionAccess, registerMember } from "@/app/actions/open-signup";
import { MemberConsent } from "@/components/profile/member-consent";
import { PlayerFields } from "@/components/profile/player-fields";
import { Button } from "@/components/ui/button";
import { CONSENT_VERSION } from "@/lib/current-profile-beta";
import { profileProblem } from "@/lib/group-entry";
import { finishWithReview } from "@/lib/invite-session";
import { signupFailures, signupPath, signupReturn } from "@/lib/open-signup";
import type { SkillLevel } from "@/lib/types";

function finish(path: string) {
  const href = signupReturn(path) ?? "/home";
  finishWithReview(href, href.startsWith("/match/") ? href.slice(7) : undefined);
}

export function MemberReturn({ path }: { path: string }) {
  useEffect(() => { finish(path); }, [path]);
  return <p role="status">원래 화면으로 돌아가고 있어요.</p>;
}

export function ActionStep({ access, path }: { access: ActionAccess; path: string }) {
  if (!signupReturn(path) || access.signup !== "open") return null;
  const owner = access.status.ownerId;
  if (!owner) return <div className="space-y-4">
    <p className="break-keep text-[15px] leading-6 text-[#42526a]">
      {path === "/create" ? "로그인하면 모집 글을 작성할 수 있어요." : "로그인 후 이 경기로 돌아와 신청 내용을 확인해요."}
      {" "}처음이라면 닉네임과 연령대, 실력만 알려주세요.
    </p>
    <SocialLogin providers={["kakao"]} returnTo={signupPath(path)} />
  </div>;
  if (access.identity !== "kakao") return <p role="alert">
    {access.identity === "anonymous" ?
      "이 기기에 익명 계정이 남아 있어요. 기록이 필요하면 이메일을 먼저 연결하세요. 카카오로 계속하려면 다른 브라우저에서 열어 주세요." :
      "다른 계정으로 로그인되어 있어요. 카카오로 계속하려면 먼저 계정을 확인해 주세요."}
    {" "}<Link href="/account" prefetch={false} className="font-bold text-[#244ff1] underline">내 계정 확인</Link>
  </p>;
  return <OpenSignup key={owner} owner={owner} path={path} />;
}

function OpenSignup({ owner, path }: { owner: string; path: string }) {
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
    const result = await registerMember(path, owner, fields).catch(() => "unavailable" as const);
    if (result === "joined" || result === "member") { finish(path); return; }
    lock.current = false;
    setBusy(false);
    if (["limited", "consent", "unavailable"].includes(result)) setError(signupFailures[result]);
    else setBlocked(signupFailures[result]);
  }

  if (blocked) return <p role="alert">{blocked}</p>;
  return <form onSubmit={submit} className="space-y-5" onChange={() => setError("")}>
    <div>
      <h2 className="text-xl font-extrabold">처음 한 번만 알려주세요</h2>
      <p className="mt-1 text-[#495871]">{path === "/create" ? "모집과 신청에 함께 쓸 프로필이에요." : "신청할 때 모집자가 볼 정보예요."}</p>
    </div>
    <PlayerFields nickname={nickname} setNickname={setNickname} ageBand={age} setAgeBand={setAge} skillLevel={skill} setSkillLevel={setSkill} />
    <MemberConsent />
    {error && <p role="alert" className="rounded-xl bg-[#fff0e9] p-3 text-[#923415]">{error}</p>}
    <div className="space-y-2">
      <p className="text-[13px] leading-5 text-[#536174]">계속하면 풋링크에 가입돼요. {path === "/create" ? "모집 글은 작성 후 직접 등록해요." : "신청은 다음 화면에서 직접 보내요."}</p>
      <Button className="w-full" size="lg" disabled={busy}>{busy ? "정보 저장 중…" : path === "/create" ? "모집 작성하기" : "참여 내용 확인"}</Button>
    </div>
  </form>;
}
