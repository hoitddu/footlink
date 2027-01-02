"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { MailCheck, ShieldCheck } from "lucide-react";

import { requestAccountCaseAction } from "@/app/actions/account";
import { changeEmailSession, EmailBackoffError, RESEND_SECONDS, resendSeconds, signOutLocally, validEmail } from "@/components/profile/account-auth";
import { SocialLogin } from "@/components/profile/social-login";
import type { SocialProvider } from "@/lib/social-config";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ACCOUNT_CASES, caseParams, type AccountCaseKind } from "@/lib/current-profile-beta";
import { reloadAccount } from "@/lib/current-profile-client";
import { getUserFacingErrorMessage } from "@/lib/errors";
import { getBrowserAuthUser } from "@/lib/supabase/browser";

// Only a deadline is shared across tabs. Never write an email, user ID or code.
const RESEND_KEY = "footlink:otp-until";

function useResendTimer() {
  const [seconds, setSeconds] = useState(0);
  const counting = seconds > 0;
  const deadline = useRef(0);
  function remaining() {
    let stored = 0;
    try {
      const value = localStorage.getItem(RESEND_KEY);
      stored = resendSeconds(Number(value));
      if (value && !stored) localStorage.removeItem(RESEND_KEY);
    } catch { /* cookies-only browser */ }
    return Math.max(resendSeconds(deadline.current), stored);
  }

  useEffect(() => {
    let timer: number;
    function sync() {
      window.clearTimeout(timer);
      const next = remaining();
      setSeconds(next);
      if (next) timer = window.setTimeout(sync, 1000);
    }
    timer = window.setTimeout(sync, 0);
    const changed = (event: StorageEvent) => { if (event.key === RESEND_KEY) sync(); };
    window.addEventListener("storage", changed);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("storage", changed);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [counting]);

  function start() {
    deadline.current = Date.now() + RESEND_SECONDS * 1000;
    try { localStorage.setItem(RESEND_KEY, String(deadline.current)); } catch { /* in-memory fallback */ }
    setSeconds(RESEND_SECONDS);
  }
  return { seconds, remaining, start };
}

export function AccountPanel({ owner, email, returnTo, providers, kakaoOnly }: { kakaoOnly: boolean; providers: SocialProvider[]; owner: string | null; email: string | null; returnTo: string }) {
  const [address, setAddress] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [confirmExit, setConfirmExit] = useState(false);
  const lock = useRef(false);

  const resend = useResendTimer();
  const otp = useRef<HTMLInputElement>(null);
  const editing = useRef(false);

  useEffect(() => {
    if (!owner || email) return;
    let active = true;
    // Resume an interrupted link only from the authenticated user's pending address.
    void getBrowserAuthUser().then((user) => {
      if (!active || editing.current || user?.id !== owner || !user.is_anonymous ||
          !user.new_email || !validEmail(user.new_email)) return;
      setAddress(user.new_email);
      setSent(true);
    }).catch(() => { /* Manual entry remains available. */ });
    return () => { active = false; };
  }, [owner, email]);

  async function changeAccount(mode: "send" | "verify" | "exit") {
    if (lock.current || (mode === "send" && resend.remaining())) return;
    lock.current = true;
    setPending(true);
    setError("");
    try {
      if (mode === "exit" && owner) {
        await signOutLocally(owner);
        reloadAccount();
        return;
      }
      await changeEmailSession(owner, address, mode === "verify" ? otp.current?.value ?? "" : undefined);
      if (mode === "verify") reloadAccount(returnTo);
      else {
        resend.start();
        if (otp.current) otp.current.value = "";
        setSent(true);
      }
    } catch (reason) {
      if (reason instanceof EmailBackoffError) resend.start();
      if (mode === "verify") otp.current?.select();
      setError(getUserFacingErrorMessage(reason, "계정을 확인할 수 없어요. 잠시 후 다시 시도해 주세요."));
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  if (kakaoOnly && !owner) {
    if (!providers.includes("kakao")) {
      return (
        <section className="surface-card min-w-0 space-y-4 p-4 sm:p-6">
          <h2 className="text-xl font-extrabold">카카오 로그인을 준비하고 있어요</h2>
          <p className="text-sm leading-6 text-[#475569]">
            지금은 경기 목록을 둘러볼 수 있어요. 초대를 받았다면 로그인이 열렸을 때 단톡방의 원래 링크를 다시 열어 주세요.
          </p>
          <Link className="block rounded-xl bg-[#244ff1] px-4 py-3 text-center font-bold text-white" href="/home" prefetch={false}>
            경기 둘러보기
          </Link>
          <Link href="/privacy" className="inline-block py-2 text-sm font-bold text-[#244ff1] underline underline-offset-2">
            개인정보 처리 안내
          </Link>
        </section>
      );
    }
    return (
      <section className="surface-card min-w-0 space-y-4 p-4 sm:p-6">
        <h2 className="text-xl font-extrabold">카카오로 로그인</h2>
        <p className="text-sm leading-6 text-[#475569]">다른 기기에서도 같은 카카오계정으로 로그인하세요. 처음 가입할 때는 단톡방에서 받은 초대 링크를 열어 주세요.</p>
        <SocialLogin providers={providers} returnTo={returnTo} />
      </section>
    );
  }

  return (
    <>
      <section className="surface-card min-w-0 space-y-4 p-4 sm:p-6">
        {!owner && !sent && !pending && <SocialLogin providers={providers} returnTo={returnTo} />}
        <h2 className="flex items-center gap-2 text-[19px] font-extrabold tracking-tight">
          <MailCheck aria-hidden size={21} className="shrink-0 text-[#244ff1]" />
          {email ? "이메일 연결 완료" : owner ? "익명 계정에 이메일 연결" : "이메일로 다시 로그인"}
        </h2>
        {email ? (
          <p className="wrap-anywhere rounded-xl bg-[#edf1ff] p-4 text-sm leading-6 text-[#263b73]">{email}{kakaoOnly ? " · 새 기기에서도 같은 카카오계정으로 로그인하세요." : " 주소로 새 기기에서도 내 활동을 불러올 수 있어요."}</p>
        ) : (
          <p className="text-sm leading-6 text-[#556277]">
            {owner ? "인증을 마칠 때까지 이 브라우저에서 로그아웃하거나 쿠키를 지우지 마세요. 이미 사용한 초대 코드는 다시 쓸 수 없고 다른 계정과 기록을 합칠 수 없어요."
              : "인증번호는 이전에 연결한 이메일로만 받을 수 있어요. 단체 초대를 받았다면 공유받은 링크에서 시작하세요."}
          </p>
        )}
        {returnTo !== "/account" && (
          <p className="rounded-xl bg-[#edf1ff] p-3 text-sm text-[#17389f]">
            {email ? <Link className="font-bold underline" href={returnTo}>이전 화면으로 돌아가기</Link>
              : "인증하면 이전 화면으로 돌아가요. 신청과 모집은 직접 확인한 뒤 진행해 주세요."}
          </p>
        )}
        <form onSubmit={(event) => {
          event.preventDefault();
          void changeAccount(confirmExit ? "exit" : sent ? "verify" : "send");
        }} className="space-y-4">
          {confirmExit ? (
            <>
              <p className="rounded-xl bg-[#fff0e9] p-3 text-sm leading-6 text-[#923415]">
                {email ? "이 기기에서 로그아웃할까요? 기록은 유지됩니다." :
                  "이메일 연결 없이 로그아웃하면 이 계정과 신청·문의 기록에 다시 접근할 수 없어요. 탈퇴나 기록 삭제는 별도로 요청해야 해요."}
              </p>
              {!email && <label className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" className="size-5 shrink-0 accent-[#244ff1]" required />
                이 익명 계정을 복구할 수 없음을 확인했어요.
              </label>}
              <div className="flex gap-2">
                <Button className="min-w-0 flex-1 whitespace-normal" disabled={pending} variant="secondary" type="button"
                  onClick={() => { setConfirmExit(false); setError(""); }}>취소</Button>
                <Button className="min-w-0 flex-1 whitespace-normal" disabled={pending}>로그아웃 확인</Button>
              </div>
            </>
          ) : !email ? (
            <>
              <label className="block space-y-2 text-sm font-bold">
                내 이메일
                <Input type="email" value={address} disabled={sent || pending} required maxLength={254}
                  placeholder="name@example.com" autoComplete="email" autoCapitalize="none"
                  onChange={(event) => { editing.current = true; setAddress(event.target.value); setError(""); }} />
              </label>
              {sent ? (
                <>
                  <p role="status" className="text-sm leading-6 text-[#556277]">가장 최근 메일의 숫자 6~10자리를 입력하세요. 메일이 보이지 않으면 주소와 스팸함을 확인하세요. 인증번호는 누구에게도 알려주지 마세요.</p>
                  <label className="block space-y-2 text-sm font-bold">
                    인증번호
                    <Input ref={otp} name="otp" readOnly={pending} autoFocus maxLength={10} className="tracking-[0.2em] tabular-nums" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,10}" required />
                  </label>
                </>
              ) : (
                <p className="text-sm leading-6 text-[#556277]">이메일은 로그인과 복구에 사용하며 별도로 동의한 경우에만 경기 알림을 보내요. 다른 선수에게는 공개하지 않아요. <Link href="/privacy" className="font-semibold text-[#244ff1] underline underline-offset-2">개인정보 처리 안내</Link></p>
              )}
              <Button className="w-full whitespace-normal" disabled={pending || (!sent && resend.seconds > 0)}>
                {pending ? "확인 중…" : sent ? (owner ? "이메일 연결 완료하기" : "로그인하기")
                  : resend.seconds ? `인증번호 다시 받기 (${resend.seconds}초)` : "인증번호 받기"}
              </Button>
              {sent ? (
                <div className="flex items-center justify-between gap-2">
                  <Button type="button" variant="ghost" disabled={pending}
                    onClick={() => { setSent(false); setError(""); }}>주소 수정</Button>
                  <Button type="button" variant="secondary" className="min-w-0 whitespace-normal tabular-nums"
                    disabled={pending || resend.seconds > 0} onClick={() => void changeAccount("send")}>
                    인증번호 다시 받기{resend.seconds > 0 && ` (${resend.seconds}초)`}
                  </Button>
                </div>
              ) : (
                <Button type="button" variant="secondary" className="w-full whitespace-normal" disabled={pending}
                  onClick={() => {
                    if (!validEmail(address)) return setError("인증번호를 받은 이메일 주소를 입력해 주세요.");
                    setError("");
                    setSent(true);
                  }}>이미 받은 인증번호 입력</Button>
              )}
            </>
          ) : null}
          {error && <p role="alert" className="text-sm text-[#923415]">{error}</p>}
        </form>
        {owner && !confirmExit && <Button type="button" className="w-full whitespace-normal text-[#556277]" variant="ghost" disabled={pending}
          onClick={() => { setConfirmExit(true); setSent(false); setError(""); }}>이 기기에서 로그아웃</Button>}
      </section>
      {owner && <AccountRights owner={owner} />}
    </>
  );
}

function AccountRights({ owner }: { owner: string }) {
  const [kind, setKind] = useState<AccountCaseKind>("access");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState("");
  const lock = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current) return;
    const form = new FormData(event.currentTarget);
    const note = String(form.get("note") ?? "").trim();
    const confirmed = form.has("deletion");
    if (!caseParams(kind, note, confirmed)) {
      setError("연락처나 링크 없이 요청 내용을 2~500자로 적어 주세요.");
      return;
    }
    lock.current = true;
    setError("");
    setPending(true);
    const unavailable = "접수 여부를 확인할 수 없어요. 로그인 상태와 접수 내역을 확인한 뒤 다시 시도해 주세요.";
    try {
      const id = await requestAccountCaseAction(owner, kind, note, confirmed);
      if (id) setReceipt(id);
      else setError(unavailable);
    } catch {
      setError(unavailable);
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  return (
    <section className="surface-card min-w-0 space-y-4 p-4 sm:p-6 text-sm leading-6">
      <h2 className="flex items-center gap-2 text-[19px] font-extrabold tracking-tight"><ShieldCheck aria-hidden size={21} className="shrink-0 text-[#244ff1]" />개인정보 요청 및 탈퇴</h2>
      {receipt ? (
        <div role="status" className="space-y-2 rounded-xl bg-[#edf1ff] p-4">
          <p>{ACCOUNT_CASES[kind]} 요청을 접수했어요. 운영자가 확인 후 처리합니다. {kind === "deletion" && "현재는 접수 단계예요. 실제 파기 확인 전까지 기록이 남아 있어요."}</p>
          <p className="wrap-anywhere text-[#556277]">접수 번호 {receipt}</p>
          <Link className="inline-block py-2 font-bold text-[#244ff1] underline underline-offset-2" href="/safety">처리 상태 보기</Link>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <label className="block space-y-2 font-bold">
            요청 종류
            <select className="block min-h-12 w-full min-w-0 rounded-xl border border-[#d3dae6] bg-white px-3 text-base font-medium focus:border-[#244ff1]"
              value={kind} disabled={pending} onChange={(e) => { setKind(e.target.value as AccountCaseKind); setError(""); }}>
              {Object.entries(ACCOUNT_CASES).map(([value, title]) => <option key={value} value={value}>{title}</option>)}
            </select>
          </label>
          <label className="block space-y-2 font-bold">
            요청 내용
            <Textarea key={kind} name="note" minLength={2} maxLength={500} onChange={() => setError("")} required disabled={pending}
              placeholder="인증번호, 연락처, 링크, 신분증 정보는 적지 마세요. (2~500자)" />
          </label>
          {kind === "deletion" && (
            <label className="flex items-start gap-2 rounded-xl bg-[#fff0e9] p-3 text-[#923415]">
              <input name="deletion" type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[#244ff1]" required />
              운영자가 확인 후 계정과 활동 기록을 삭제하면 복구할 수 없어요. 동의 철회와 탈퇴를 요청합니다.
            </label>
          )}
          {error && <p role="alert" className="text-[#923415]">{error}</p>}
          <Button className="w-full whitespace-normal" variant="secondary" disabled={pending}>{pending ? "접수 중…" : kind === "deletion" ? "탈퇴 및 삭제 요청하기" : "운영자에게 요청하기"}</Button>
        </form>
      )}
    </section>
  );
}
