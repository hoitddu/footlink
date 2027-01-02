"use client";

import { useEffect, useRef, useState } from "react";
import { Copy, Link2, Share2, UserPlus } from "lucide-react";
import { hostGameLink, type HostLinkAction, type HostLinkResult } from "@/app/actions/host-game-link";
import { Button } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { shortDate } from "@/lib/beta-safety";

const warning = "rounded-xl bg-[#fff3df] p-3 font-medium text-[#743607]";
const confirmStop = "이 경기의 총무 가입 링크를 중지할까요? 기존 회원과 참가 신청은 그대로 유지돼요.";
const failed: HostLinkResult = { status:"error", message:"링크 상태를 확인하지 못했어요. 다시 조회하세요.", canStop:false };

function Invitation({ url }: { url: string }) {
  const [message, setMessage] = useState("");
  const field = useRef<HTMLInputElement>(null);
  async function share(native: boolean) {
    setMessage("");
    if (native && navigator.share) {
      try {
        await navigator.share({ title:"풋링크 경기 초대", text:"만 19세 이상만 가입할 수 있어요. 가입 후 경기 참가 신청을 따로 해 주세요.", url });
        return;
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setMessage("가입 링크를 복사했어요. 초대할 분에게만 보내세요.");
    } catch {
      field.current?.focus();
      field.current?.select();
      setMessage("자동 복사가 안 돼요. 위 링크를 길게 눌러 직접 복사하세요.");
    }
  }
  return (
    <section className="space-y-2">
      <p>초대할 분에게만 공유하세요. 이 창을 닫으면 링크 주소를 다시 볼 수 없어요.</p>
      <input ref={field} aria-label="경기 가입 링크" readOnly value={url} autoComplete="off" spellCheck={false}
        onFocus={event => event.currentTarget.select()}
        className="min-h-12 w-full min-w-0 rounded-xl border border-[#ccd5e5] bg-white px-3 text-base" />
      <div className="grid gap-2 min-[400px]:grid-cols-2">
        <Button type="button" className="gap-2" onClick={() => share(true)}><Share2 aria-hidden size={17} />가입 링크 공유</Button>
        <Button type="button" className="gap-2" variant="secondary" onClick={() => share(false)}><Copy aria-hidden size={17} />가입 링크 복사</Button>
      </div>
      <p role="status" className="font-semibold text-[#17389f] empty:hidden">{message}</p>
    </section>
  );
}

function HostInvite({ matchId }: { matchId: string }) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<HostLinkResult | null>(null);
  const serial = useRef(0);
  const inFlight = useRef(false);

  function close() {
    serial.current++;
    inFlight.current = false;
    setOpen(false);
    setResult(null);
  }
  async function run(action: HostLinkAction) {
    if (inFlight.current) return;
    if (action === "revoke" && !window.confirm(confirmStop)) return;
    if (action === "create" && result?.status === "active" &&
        !window.confirm("이전 가입 링크는 즉시 만료돼요. 새 링크를 만들까요?")) return;
    inFlight.current = true;
    const request = ++serial.current;
    setResult(null);
    const next = await hostGameLink(matchId, action).catch(() => failed);
    if (request !== serial.current) return;
    inFlight.current = false;
    setResult(next);
  }

  const expiresAt = result && "expiresAt" in result ? result.expiresAt : null;
  useEffect(() => {
    if (!open) return;
    window.addEventListener("pagehide", close);
    const timer = expiresAt ? window.setTimeout(close, Math.max(0, Date.parse(expiresAt)-Date.now())) : undefined;
    return () => {
      window.removeEventListener("pagehide", close);
      window.clearTimeout(timer);
    };
  }, [open, expiresAt]);

  return (
    <Sheet open={open} onOpenChange={next => {
      if (!next) return close();
      setOpen(true);
      void run("status");
    }}>
      <SheetTrigger asChild>
        <Button type="button" variant="subtle" size="sm" className="gap-2"><UserPlus size={17} aria-hidden />신규 회원 초대</Button>
      </SheetTrigger>
      <SheetContent className="text-sm leading-6">
        <SheetTitle className="pr-8 text-[21px] font-extrabold tracking-tight">신규 회원 초대</SheetTitle>
        <SheetDescription className="mt-2 text-muted">
          만 19세 이상이면 이 링크로 가입하고 경기 화면에서 참가를 신청할 수 있어요. 참가 확정은 총무가 따로 진행해요.
        </SheetDescription>
        <div className="mt-4 min-w-0 space-y-3">
          {!result && <p role="status" className="rounded-xl bg-[#f4f6fa] p-4">가입 링크 확인 중…</p>}
          {result?.status === "error" && <>
            <p role="alert" className={warning}>{result.message}</p>
            <Button type="button" className="w-full" variant="secondary" onClick={() => run("status")}>다시 조회</Button>
          </>}
          {result?.status === "revoked" && <>
            <p role="status">이 경기의 가입 링크를 중지했어요.</p>
            <Button type="button" className="w-full" variant="secondary" onClick={() => run("status")}>다시 조회</Button>
          </>}
          {result && "capacity" in result && <>
            <div className="space-y-1 rounded-xl bg-[#edf1ff] p-3 text-[#17389f]">
              <p className="flex flex-wrap items-center gap-2 text-base font-extrabold">
                <Link2 size={17} aria-hidden />이 경기로 가입 {result.joined} / {result.capacity}명
              </p>
              <p className="font-semibold">{expiresAt ? shortDate(expiresAt)+"까지 유효" : "발급 후 최대 48시간 · 경기 시작 전까지"}</p>
              <p>총무 한 명당 24시간에 최대 10명이 가입할 수 있어요. 재발급해도 한도는 유지돼요.</p>
            </div>
            <p>회원 정원과 경기 자리를 미리 예약하지 않아요. 전체 정원이나 모집 인원이 차면 가입이 막혀요. 경기 수정·취소·보류 시 링크는 만료돼요.</p>
            {result.status === "created" ? <Invitation url={result.url} /> : <>
              {result.status === "active" && <p className={warning}>사용 중인 링크가 있어요. 재발급하면 이전 링크는 만료돼요.</p>}
              <Button type="button" className="w-full" onClick={() => run("create")}>
                {result.status === "active" ? "가입 링크 재발급" : "가입 링크 만들기"}
              </Button>
            </>}
          </>}
          {(result?.status === "active" || result?.status === "created" || (result?.status === "error" && result.canStop)) &&
            <Button type="button" variant="ghost" className="w-full text-[#a32d26]" onClick={() => run("revoke")}>가입 링크 중지</Button>}
          <SheetClose asChild><Button type="button" variant="secondary" className="w-full">초대창 닫기</Button></SheetClose>
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function HostGameLink({ matchId }: { matchId: string }) {
  return <HostInvite key={matchId} matchId={matchId} />;
}

export function RevokeHostGameLink({ matchId }: { matchId: string }) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  async function revoke() {
    if (pending || !window.confirm(confirmStop)) return;
    setPending(true);
    setMessage("");
    const result = await hostGameLink(matchId,"revoke").catch(() => failed);
    setPending(false);
    setMessage(result.status === "revoked" ? "현재 사용 중인 총무 가입 링크가 없어요."
      : result.status === "error" ? result.message : "링크 상태를 다시 확인하세요.");
  }
  return (
    <div>
      <Button type="button" variant="secondary" disabled={pending} onClick={revoke} className="text-[#a32d26]">
        {pending ? "중지 중…" : "이 경기 총무 가입 링크 중지"}
      </Button>
      <p role="status" className="mt-1 text-sm empty:hidden">{message}</p>
    </div>
  );
}
