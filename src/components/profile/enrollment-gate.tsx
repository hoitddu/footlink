"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { getActionAccess, type ActionAccess } from "@/app/actions/open-signup";
import { ActionStep } from "@/components/profile/open-signup";
import { resumeGroupForAction } from "@/lib/invite-session";
import { signupFailures, signupReturn, type SignupWindow } from "@/lib/open-signup";
import { accountReturn } from "@/lib/account-return";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowUpRight, LoaderCircle, TicketCheck } from "lucide-react";

import { enrollAction, getEnrollmentAction, getInviteWindowAction, prepareEnrollmentAction, renewConsentAction } from "@/app/actions/account";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isDemoDataSource } from "@/lib/app-config";
import { CONSENT_VERSION, type BetaStatus } from "@/lib/current-profile-beta";

type GateState = "browse" | "checking" | "closed" | "invite" | "renew" | "recovery" | "enrolled" | "operator" | "suspended" | "session" | "error";

function gateState(status: BetaStatus): GateState {
  if (status.suspended) return "suspended";
  if (status.renew) return "renew";
  if (status.recovery) return "recovery";
  if (status.enrolled) return "enrolled";
  return status.operator ? "operator" : "invite";
}

type GateProps = { children: ReactNode; initialAccess?: ActionAccess };

export function EnrollmentGate({ children, initialAccess }: GateProps) {
  if (isDemoDataSource()) return children;
  return <LiveGate initialAccess={initialAccess}>{children}</LiveGate>;
}

function LiveGate({ children, initialAccess }: GateProps) {
  const path = accountReturn(usePathname());
  const accountHref = "/account?returnTo=" + encodeURIComponent(path);
  const [access, setAccess] = useState<ActionAccess | null>(null);
  const signup: SignupWindow = access?.signup ?? "closed";
  const [state, setState] = useState<GateState>("checking");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const lock = useRef(false);
  const owner = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      const result = initialAccess ?? await getActionAccess(path);
      if (!active) return;
      owner.current = result.status.ownerId;
      const next = gateState(result.status);
      if (next !== "invite") { setState(next); return; }
      if (!signupReturn(path)) { setState("browse"); return; }
      if (resumeGroupForAction(path)) return;
      setAccess(result);
      const { signup, codes } = result;
      if (codes === null && signup === "closed") setState("error");
      else setState(codes && signup !== "full" ? "invite" : "closed");
    }
    void load().catch(() => { if (active) setState("error"); });
    return () => { active = false; };
  }, [initialAccess, path]);

  async function enroll(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || (state !== "invite" && state !== "renew")) return;
    lock.current = true;
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    try {
      const input = {
        code: String(form.get("invite") ?? ""),
        adult: form.has("adult"),
        consent: form.has("consent"),
        sharing: form.has("sharing"),
        version: CONSENT_VERSION,
      };
      if (state === "renew") {
        const id = owner.current;
        if (!id || !await renewConsentAction(id, input)) {
          setError("갱신을 확인하지 못했어요. 처리 안내 게시 여부와 로그인 상태를 확인하세요.");
          return;
        }
        const status = await getEnrollmentAction();
        setState(status.ownerId === id ? gateState(status) : "session");
        return;
      }
      const id = await prepareEnrollmentAction(owner.current, input);
      if (!id) {
        setState(await getInviteWindowAction() ? "session" : "closed");
        return;
      }
      owner.current = id;
      const result = await enrollAction(id, input);
      if (result === "session") {
        setState("session");
        return;
      }
      if (result === "limited") {
        setError("초대 확인 횟수를 초과했어요. 한 시간 뒤 다시 시도해 주세요.");
        return;
      }
      if (result === "invalid") {
        if (!await getInviteWindowAction()) { setState("closed"); return; }
        setError("초대 코드가 유효하지 않거나 지금은 모집이 마감됐어요. 초대한 분에게 확인해 주세요.");
        return;
      }
      const status = await getEnrollmentAction();
      setState(status.ownerId === id ? gateState(status) : "session");
    } catch {
      // A failed reply can follow a successful redemption. Recheck the persisted
      // session before offering another attempt with a single-use code.
      setState("error");
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  if (state === "enrolled") return children;
  if (state === "browse") return (
    <section className="surface-card space-y-3 p-5 text-sm leading-6">
      <h2 className="text-lg font-extrabold">내 프로필</h2>
      <p>경기를 신청하거나 모집할 때 프로필을 설정할 수 있어요.</p>
      <Button asChild className="w-full"><Link href="/home" prefetch={false}>경기 찾기</Link></Button>
      <Link href={accountHref} prefetch={false} className="block py-2 text-center font-bold text-[#244ff1]">기존 회원 로그인</Link>
    </section>
  );
  if (state === "checking") return <p role="status" className="mx-auto flex w-full max-w-[630px] items-center justify-center gap-2 p-4 text-sm text-[#556277]">
    <LoaderCircle aria-hidden size={18} className="motion-safe:animate-spin" />회원 상태를 확인하고 있어요.
  </p>;

  return (
    <section className="surface-card mx-auto w-full max-w-[630px] min-w-0 space-y-4 p-4 text-sm leading-6 text-[#556277] sm:p-6">
      {(!initialAccess || state === "suspended") && <h2 className="flex items-center gap-2.5 text-[21px] font-extrabold tracking-tight text-[#101828]">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#edf1ff] text-[#244ff1]">
          <TicketCheck aria-hidden size={22} />
        </span>
        {state === "suspended" ? "현재 이용이 제한된 계정이에요" : path === "/create" ? "용병 모집하기" : "계정 확인"}
      </h2>}
      {(state === "invite" || state === "closed") && access && signup === "open" &&
        <ActionStep access={access} path={path} />}
      {state === "invite" && signup === "reserved" && <p>{signupFailures.reserved}</p>}
      {state === "invite" || state === "renew" ? (
        <details open={state === "renew" || signup !== "open"}>
        <summary className={signup === "open" ? "cursor-pointer py-2 font-semibold" : "hidden"}>개인 초대 코드가 있어요</summary>
        <form onSubmit={enroll} className="space-y-4">
          {state === "renew" ? (
            <p>참가 확정과 연락처 제공 방식이 바뀌었어요. 기존 회원은 초대 코드 없이 새 안내를 확인할 수 있어요.</p>
          ) : <>
          <p>단체 초대는 받은 링크에서 경기 신청이나 모집을 시작하세요. 모집과 신청은 만 19세 이상 회원만 가능해요. 이전에 이메일을 연결했다면 먼저 <Link className="font-bold text-[#244ff1] underline underline-offset-2" href={accountHref}>로그인</Link>하세요.</p>
          <label className="block space-y-1.5 font-bold text-[#101828]">
            초대 코드
            <Input name="invite" className="uppercase tracking-wider placeholder:tracking-normal" autoComplete="off" spellCheck={false} autoCapitalize="characters" pattern="[A-Za-z0-9]{16}" required placeholder="영문·숫자 16자리" />
          </label>
          <p>초대 코드는 확인 즉시 한 번 사용돼요. 이메일 인증 전까지 이 브라우저와 쿠키를 유지해 주세요. 인증을 마쳐야 프로필 저장과 모집·신청이 가능해요.</p>
          </> }
          <div className="space-y-1 rounded-2xl bg-[#f4f6fa] p-3 text-[#101828] sm:p-4">
            <Link className="font-bold text-[#244ff1] underline underline-offset-2" href="/privacy" target="_blank" rel="noopener noreferrer">이용 규칙과 개인정보 처리 안내 보기 <ArrowUpRight className="inline" size={16} aria-hidden /></Link>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 py-1.5 font-medium">
              <input className="size-5 shrink-0 accent-[#244ff1]" name="adult" type="checkbox" required />
              저는 만 19세 이상입니다. (필수)
            </label>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 py-1.5 font-medium">
              <input className="size-5 shrink-0 accent-[#244ff1]" name="consent" type="checkbox" required />
              이용 규칙 및 참여에 필요한 개인정보 수집·이용에 동의합니다. (필수)
            </label>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 py-1.5 font-medium">
              <input className="size-5 shrink-0 accent-[#244ff1]" name="sharing" type="checkbox" required />
              신청 정보를 해당 모집자에게, 모집 연락처를 확정 선수에게 경기 조율 목적으로 제공하는 데 동의합니다. (필수)
            </label>
            <p className="text-xs leading-5">동의를 거부하면 모집·신청은 제한되며 경기 목록은 볼 수 있어요. 연락처는 경기 시작 전까지만 열려요.</p>
          </div>
          {error && <p role="alert" className="rounded-xl bg-[#fff0e9] p-3 text-[#923415]">{error}</p>}
          <Button className="w-full whitespace-normal" size="lg" disabled={pending}>{pending ? "확인 중…" : state === "renew" ? "변경 내용에 동의하기" : "초대 확인하고 계속하기"}</Button>
        </form>
        </details>
      ) : state === "recovery" ? (
        <div className="space-y-3">
          <p>초대 확인을 마쳤어요. 다른 기기에서도 내 경기를 찾을 수 있도록 이메일을 인증해 주세요. 메일이 늦거나 인증에 실패해도 새 초대 코드 없이 이 브라우저에서 이어갈 수 있어요.</p>
          <Link href={accountHref} prefetch={false} className="block min-h-12 rounded-xl bg-[#244ff1] p-3 text-center font-bold text-white">이메일 인증하고 돌아오기</Link>
        </div>
      ) : state === "operator" ? (
        <div className="space-y-3">
          <p>운영자 계정은 초대 코드를 사용할 수 없어요. 모집자 프로필을 등록하면 직접 경기를 만들 수 있어요.</p>
          <Link href="/ops/host" className="block min-h-11 py-2 font-bold text-[#244ff1] underline">모집자 프로필 등록</Link>
          <Link href="/ops" prefetch={false} className="block min-h-12 rounded-xl bg-[#244ff1] p-3 text-center font-bold text-white">운영자 도구 열기</Link>
          <Link href="/account" prefetch={false} className="block min-h-11 py-2 font-bold text-[#244ff1] underline underline-offset-2">내 계정 관리</Link>
        </div>
      ) : state === "closed" ? (signup === "open" ? null :
        <div className="space-y-3">
          <p>{signupFailures[signup]}</p>
          <Link href={accountHref} prefetch={false} className="block font-bold text-[#244ff1] underline underline-offset-2">기존 회원 로그인</Link>
          <Link href="/home" prefetch={false} className="block font-bold text-[#244ff1]">전체 경기 보기</Link>
        </div>
      ) : state === "suspended" ? (
        <Link className="block font-bold text-[#244ff1] underline underline-offset-2" href={accountHref}>계정 관리에서 이의 신청하기</Link>
      ) : (
        <div role="alert" className="space-y-4">
          <p>{state === "session" ? "계정이 바뀌었거나 로그인이 유지되지 않아요. 브라우저에서 쿠키를 허용한 뒤 다시 불러오세요." : "회원 상태를 불러오지 못했어요."}</p>
          <Link className="block font-bold text-[#244ff1] underline underline-offset-2" href={accountHref}>계정 및 로그인 상태 확인</Link>
          <Button type="button" onClick={() => window.location.reload()}>다시 불러오기</Button>
        </div>
      )}
    </section>
  );
}
