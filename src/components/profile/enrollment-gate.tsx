"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ShieldCheck } from "lucide-react";

import { enrollAction, getEnrollmentAction, prepareEnrollmentAction } from "@/app/actions/account";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isDemoDataSource } from "@/lib/app-config";
import { CONSENT_VERSION, type BetaStatus } from "@/lib/current-profile-beta";

type GateState = "checking" | "invite" | "enrolled" | "suspended" | "session" | "error";

function gateState(status: BetaStatus): GateState {
  return status.suspended ? "suspended" : status.enrolled ? "enrolled" : "invite";
}

export function EnrollmentGate({ children }: { children: ReactNode }) {
  if (isDemoDataSource()) return children;
  return <LiveGate>{children}</LiveGate>;
}

function LiveGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<GateState>("checking");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const lock = useRef(false);
  const owner = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    void getEnrollmentAction().then(
      (status) => {
        if (!active) return;
        owner.current = status.ownerId;
        setState(gateState(status));
      },
      () => { if (active) setState("error"); },
    );
    return () => { active = false; };
  }, []);

  async function enroll(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current) return;
    lock.current = true;
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    try {
      const input = {
        code: String(form.get("invite") ?? ""),
        adult: form.has("adult"),
        consent: form.has("consent"),
        version: CONSENT_VERSION,
      };
      const id = await prepareEnrollmentAction(owner.current, input);
      if (!id) {
        setState("session");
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
        setError("초대 코드가 유효하지 않거나 지금은 모집이 마감됐어요. 초대한 분에게 확인해 주세요.");
        return;
      }
      const status = await getEnrollmentAction();
      setState(status.ownerId === id ? gateState(status) : "session");
    } catch {
      setError("참여 자격을 확인하지 못했어요. 잠시 후 다시 시도해 주세요.");
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  if (state === "enrolled") return children;
  if (state === "checking") return <p role="status" className="p-4 text-sm">초대 상태를 확인하고 있어요.</p>;

  return (
    <section className="surface-card space-y-3 rounded-[20px] p-4 text-sm leading-6 text-[#50635d]">
      <h2 className="flex items-center gap-2 text-lg font-bold text-[#092e27]">
        <ShieldCheck aria-hidden size={20} />
        {state === "suspended" ? "현재 이용이 제한된 계정이에요" : "수원 초대 베타"}
      </h2>
      {state === "invite" ? (
        <form onSubmit={enroll} className="space-y-3">
          <p>모집과 신청은 초대받은 만 19세 이상만 가능해요. 이전에 이메일을 연결했다면 먼저 <Link className="font-bold underline" href="/account">로그인</Link>하세요.</p>
          <label className="block space-y-1 font-bold text-[#092e27]">
            초대 코드
            <Input name="invite" autoComplete="off" spellCheck={false} autoCapitalize="characters" pattern="[A-Za-z0-9]{16}" required placeholder="영문·숫자 16자리" />
          </label>
          <p>익명 계정은 이 브라우저에 연결돼요. 이메일 연결 전에 쿠키를 지우면 활동을 복구할 수 없어요.</p>
          <div className="space-y-1 rounded-2xl bg-[#f5f7f6] p-3 text-[#092e27]">
            <Link className="font-bold underline" href="/privacy" target="_blank" rel="noopener noreferrer">베타 이용 규칙과 개인정보 처리 안내 보기 ↗</Link>
            <label className="flex min-h-11 items-center gap-3">
              <input className="size-5 shrink-0 accent-[#092e27]" name="adult" type="checkbox" required />
              저는 만 19세 이상입니다. (필수)
            </label>
            <label className="flex min-h-11 items-center gap-3">
              <input className="size-5 shrink-0 accent-[#092e27]" name="consent" type="checkbox" required />
              베타 이용 규칙 및 참여에 필요한 개인정보 수집·이용에 동의합니다. (필수)
            </label>
          </div>
          {error && <p role="alert" className="text-[#923415]">{error}</p>}
          <Button className="w-full" disabled={pending}>{pending ? "확인 중…" : "초대 확인하고 계속하기"}</Button>
        </form>
      ) : state === "suspended" ? (
        <Link className="block font-bold underline" href="/account">계정 관리에서 이의 신청하기</Link>
      ) : (
        <div role="alert" className="space-y-3">
          <p>{state === "session" ? "계정이 바뀌었거나 로그인이 유지되지 않아요. 브라우저에서 쿠키를 허용한 뒤 다시 불러오세요." : "초대 상태를 불러오지 못했어요."}</p>
          <Link className="block font-bold underline" href="/account">계정 및 로그인 상태 확인</Link>
          <Button type="button" onClick={() => window.location.reload()}>다시 불러오기</Button>
        </div>
      )}
    </section>
  );
}
