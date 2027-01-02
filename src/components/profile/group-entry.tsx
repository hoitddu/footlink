"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { checkGroupInvite, joinGroup } from "@/app/actions/group-entry";
import { PlayerFields } from "@/components/profile/player-fields";
import { SocialLogin } from "@/components/profile/social-login";
import { Button } from "@/components/ui/button";
import { CONSENT_VERSION } from "@/lib/current-profile-beta";
import { type InviteCheck, inviteFailures, profileProblem, validGroupToken } from "@/lib/group-entry";
import { signalLaunch } from "@/lib/launch-events";
import type { SocialProvider } from "@/lib/social-config";
import type { SkillLevel } from "@/lib/types";

const key = "fl.group.v1";
const lifetime = 15 * 60_000;
function forget() {
  try { sessionStorage.removeItem(key); } catch { /* blocked storage */ }
}

// This tab only. Never place the token in a query, a path, the OAuth state or a referrer.
function recover() {
  const hash = location.hash.slice(1);
  if (hash) {
    history.replaceState(history.state, "", location.pathname);
    forget();
    if (!validGroupToken(hash)) return null;
    sessionStorage.setItem(key, JSON.stringify({token:hash, until:Date.now()+lifetime}));
  }
  const raw = sessionStorage.getItem(key);
  if (!raw) return null;
  const { token, until } = JSON.parse(raw);
  if (validGroupToken(token) && Number.isSafeInteger(until) && until > Date.now() && until <= Date.now()+lifetime)
    return { token, until: Number(until) };
  forget();
  return null;
}

export function GroupEntry({providers}: {providers: SocialProvider[]}) {
  const [info, setInfo] = useState<InviteCheck | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [nickname, setNickname] = useState("");
  const [age, setAge] = useState(0);
  const [skill, setSkill] = useState<SkillLevel | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const token = useRef("");
  const [copyUrl, setCopyUrl] = useState("");

  useEffect(() => {
    let active = true;
    let timeout: number | undefined;
    async function load() {
      let invite;
      try { invite = recover(); }
      catch { forget(); setInfo({state:"error",reason:"storage"}); return; }
      if (!invite) { setInfo({state:"error",reason:"invalid"}); return; }
      token.current = invite.token;
      timeout = window.setTimeout(() => {
        active = false; token.current = ""; forget(); setCopyUrl(""); setInfo({state:"error",reason:"invalid"});
      }, invite.until - Date.now());
      const result = await checkGroupInvite(invite.token).catch((): InviteCheck => ({state:"error",reason:"unavailable"}));
      if (!active) return;
      if (result.state === "member") { forget(); location.replace(result.href); return; }
      if (result.state === "login") {
        setCopyUrl(location.origin + "/join#" + invite.token);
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
      setInfo(null); setCopyUrl(""); setError(""); setAttempt(n => n+1);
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
    const form = new FormData(event.currentTarget);
    const fields = {
      nickname:nickname.trim(), age, skill, adult:form.has("adult"), consent:form.has("consent"),
      sharing:form.has("sharing"), version:CONSENT_VERSION,
    };
    const problem = profileProblem(fields);
    if (problem) { setError(problem); return; }
    lock.current = true; setBusy(true); setError("");
    const result = await joinGroup(token.current, info.owner, fields)
      .catch((): InviteCheck => ({state:"error",reason:"unavailable"}));
    if (result.state === "member") { forget(); location.replace(result.href); return; }
    lock.current = false; setBusy(false);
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
  if (info.state === "error") return <>
    <p role="alert" className="rounded-xl bg-[#f0f4fa] p-4 text-base font-semibold">{inviteFailures[info.reason]}</p>
    {["unavailable","session","identity","limited"].includes(info.reason) &&
      <Button className="w-full" onClick={() => {setInfo(null);setAttempt(n => n+1);}}>다시 확인하기</Button>}
  </>;
  if (info.state === "login") return <>
    <div>
      <p className="text-lg font-extrabold">초대가 확인됐어요</p>
      <p className="mt-1 text-[#495871]">만 19세 이상이라면 별도 코드 없이 로그인하고 선수 정보를 등록하세요.</p>
    </div>
    <div onSubmitCapture={() => signalLaunch("login")}>
      <SocialLogin providers={providers} returnTo="/join" fallbackUrl={copyUrl} />
    </div>
  </>;
  if (info.state !== "signup") return null;
  return <form onSubmit={submit} className="space-y-5" onChange={() => setError("")}>
    <div>
      <h2 className="text-xl font-extrabold">어떤 선수인가요?</h2>
      <p className="mt-1 text-[#495871]">신청할 때 모집자가 볼 정보예요. 가입만으로 경기 참가가 확정되진 않아요.</p>
    </div>
    <PlayerFields nickname={nickname} setNickname={setNickname} ageBand={age} setAgeBand={setAge} skillLevel={skill} setSkillLevel={setSkill} />
    <fieldset className="space-y-1 rounded-2xl bg-[#f4f6fa] p-4">
      <legend className="sr-only">필수 동의</legend>
      <Link href="/privacy" className="font-bold text-[#1946cc] underline" target="_blank" rel="noopener noreferrer">이용 규칙과 개인정보 처리 안내</Link>
      {[
        ["adult","만 19세 이상입니다."],
        ["consent","이용 규칙과 참여에 필요한 개인정보 수집·이용에 동의합니다."],
        ["sharing","경기 조율을 위해 신청 정보를 해당 모집자에게, 모집 연락처를 확정 선수에게 제공하는 데 동의합니다."],
      ].map(([name, label]) => <label key={name} className="flex min-h-11 cursor-pointer items-center gap-3 py-1.5">
        <input required type="checkbox" className="size-5 shrink-0 accent-[#244ff1]" name={name} />
        <span>{label} (필수)</span>
      </label>)}
      <p className="text-xs leading-5 text-[#536174]">동의하지 않아도 경기는 둘러볼 수 있어요. 모집 연락처는 경기 시작 전까지만 열려요.</p>
    </fieldset>
    {error && <p role="alert" className="rounded-xl bg-[#fff0e9] p-3 text-[#923415]">{error}</p>}
    <Button className="w-full" size="lg" disabled={busy}>{busy ? "가입 확인 중…" : info.game ? "가입하고 초대 경기 보기" : "가입하고 경기 찾기"}</Button>
  </form>;
}
