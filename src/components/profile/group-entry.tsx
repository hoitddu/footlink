"use client";

import { MemberConsent } from "@/components/profile/member-consent";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { checkGroupInvite, joinGroup, type InvitePreview } from "@/app/actions/group-entry";
import { PlayerFields } from "@/components/profile/player-fields";
import { SocialLogin } from "@/components/profile/social-login";
import { Button } from "@/components/ui/button";
import { CONSENT_VERSION } from "@/lib/current-profile-beta";
import { type InviteCheck, inviteFailures, profileProblem } from "@/lib/group-entry";
import { signalLaunch } from "@/lib/launch-events";
import type { SocialProvider } from "@/lib/social-config";
import type { SkillLevel } from "@/lib/types";

import { type Invitation, browseGroupInvite, finishGroupInvite, forgetInvite as forget, recoverGroupInvite } from "@/lib/invite-session";

export function GroupEntry({providers}: {providers: SocialProvider[]}) {
  const [info, setInfo] = useState<InvitePreview | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [nickname, setNickname] = useState("");
  const [age, setAge] = useState(0);
  const [skill, setSkill] = useState<SkillLevel | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const current = useRef<Invitation | null>(null);
  const [copyUrl, setCopyUrl] = useState("");

  useEffect(() => {
    let active = true;
    let timeout: number | undefined;
    async function load() {
      let invite;
      try { invite = recoverGroupInvite(); }
      catch { forget(); setInfo({state:"error",reason:"storage"}); return; }
      if (!invite) { setInfo({state:"error",reason:"invalid"}); return; }
      current.current = invite;
      timeout = window.setTimeout(() => {
        active = false; current.current = null; forget(); setCopyUrl(""); setInfo({state:"error",reason:"invalid"});
      }, invite.until - Date.now());
      const result = await checkGroupInvite(invite.token, invite.matchId, invite.action).catch((): InviteCheck => ({state:"error",reason:"unavailable"}));
      if (!active) return;
      if (result.state === "browse") {
        try {
          if (!browseGroupInvite(invite, result.href)) setInfo({state:"error",reason:"invalid"});
        } catch { forget(); setInfo({state:"error",reason:"storage"}); }
        return;
      }
      if (result.state === "member") { finishGroupInvite(invite, result.href); return; }
      if (result.state === "existing") {
        clearTimeout(timeout);
        current.current = null;
        forget();
        setCopyUrl("");
        signalLaunch("closed");
      } else if (result.state === "login") {
        setCopyUrl(location.origin + (invite.matchId ? "/match/"+invite.matchId+"#invite=" : "/join#") + invite.token);
        signalLaunch("link");
        if (["failed","email","busy"].includes(new URLSearchParams(location.search).get("social") ?? "")) signalLaunch("login_error");
      } else if (result.state === "signup") {
        signalLaunch("form");
      } else {
        const retry = ["unavailable","limited","identity","session"].includes(result.reason);
        if (!retry) forget();
        signalLaunch(result.reason === "unavailable" ? "lookup_error" : "closed");
      }
      setInfo(result);
    }
    void load();
    function refresh() {
      current.current = null; setInfo(null); setCopyUrl(""); setError(""); setAttempt(n => n+1);
    }
    function restore(event: PageTransitionEvent) { if (event.persisted) refresh(); }
    window.addEventListener("hashchange", refresh);
    window.addEventListener("pageshow", restore);
    return () => {
      active = false; clearTimeout(timeout);
      window.removeEventListener("hashchange", refresh);
      window.removeEventListener("pageshow", restore);
    };
  }, [attempt]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (info?.state !== "signup" || lock.current) return;
    const invite = current.current;
    if (!invite || invite.until <= Date.now()) {
      forget(); setInfo({state:"error",reason:"invalid"}); return;
    }
    const form = new FormData(event.currentTarget);
    const fields = {
      nickname:nickname.trim(), age, skill, adult:form.has("adult"), consent:form.has("consent"),
      sharing:form.has("sharing"), version:CONSENT_VERSION,
    };
    const problem = profileProblem(fields);
    if (problem) { setError(problem); return; }
    lock.current = true; setBusy(true); setError("");
    const result = await joinGroup(invite.token, info.owner, fields, invite.matchId)
      .catch((): InviteCheck => ({state:"error",reason:"unavailable"}));
    lock.current = false; setBusy(false);
    if (invite !== current.current) return;
    if (result.state === "member") { finishGroupInvite(invite, result.href); return; }
    if (result.state !== "error") return;
    if (["unavailable","limited","consent"].includes(result.reason)) {
      if (result.reason === "unavailable") signalLaunch("signup_error");
      setError(inviteFailures[result.reason]);
    } else {
      if (["revoked","expired","invalid","full","closed"].includes(result.reason)) forget();
      setInfo(result);
    }
  }

  if (!info) return <p role="status">초대를 확인하고 있어요.</p>;
  if (info.state === "existing") return <>
    <p className="text-lg font-extrabold">이번 링크의 신규 가입 한도가 찼어요</p>
    <p>기존 회원은 로그인하면 초대받은 경기로 돌아가요. 참가 신청은 경기 화면에서 따로 해 주세요.</p>
    <Button asChild className="w-full">
      <Link href={"/account?returnTo=" + encodeURIComponent(info.href)} prefetch={false}>기존 회원 로그인</Link>
    </Button>
    <Button asChild className="w-full" variant="secondary">
      <Link href={info.href} prefetch={false}>초대 경기 먼저 보기</Link>
    </Button>
  </>;
  if (info.state === "error") return <>
    <p role="alert" className="rounded-xl bg-[#f0f4fa] p-4 text-base font-semibold">{inviteFailures[info.reason]}</p>
    {["unavailable","session","identity","limited"].includes(info.reason) &&
      <Button className="w-full" onClick={() => {setInfo(null);setAttempt(n => n+1);}}>다시 확인하기</Button>}
  </>;
  if (info.state === "login") return <>
    <div>
      <p className="text-lg font-extrabold">초대가 확인됐어요</p>
      <p className="mt-1 text-[#495871]">만 19세 이상이면 로그인 후 신청이나 모집을 이어갈 수 있어요.</p>
    </div>
    <div onSubmitCapture={() => signalLaunch("login")}>
      <SocialLogin providers={providers} returnTo="/join" fallbackUrl={copyUrl} />
    </div>
  </>;
  if (info.state !== "signup") return null;
  return <form onSubmit={submit} className="space-y-5" onChange={() => setError("")}>
    <div>
      <h2 className="text-xl font-extrabold">처음 한 번만 알려주세요</h2>
      <p className="mt-1 text-[#495871]">계속하면 풋링크에 가입돼요. {info.game ? "다음 화면에서 직접 참가를 신청해 주세요." : "다음 화면에서 모집할 경기를 작성해 주세요."}</p>
    </div>
    <PlayerFields nickname={nickname} setNickname={setNickname} ageBand={age} setAgeBand={setAge} skillLevel={skill} setSkillLevel={setSkill} />
    <MemberConsent />
    {error && <p role="alert" className="rounded-xl bg-[#fff0e9] p-3 text-[#923415]">{error}</p>}
    <Button className="w-full" size="lg" disabled={busy}>{busy ? "확인 중…" : info.game ? "참여 내용 확인" : "모집 작성하기"}</Button>
  </form>;
}
