"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Copy, Link2, Share2, UserPlus } from "lucide-react";
import { hostGameLink, type HostLinkAction, type HostLinkResult } from "@/app/actions/host-game-link";
import { ReviewBooking } from "@/components/create/review-booking";
import { Button } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { shortDate } from "@/lib/beta-safety";

const warning = "rounded-xl bg-[#fff3df] p-3 font-medium text-[#743607]";
const confirmStop = "이 경기의 모집자가 만든 가입 링크를 중지할까요? 남은 가입 예약은 해제되고, 기존 회원과 참가 신청은 그대로 유지돼요.";
const failed: HostLinkResult = { status: "error", message: "처리 결과를 확인하지 못했어요. 링크 상태를 다시 조회하세요.", canStop: false };

function Invitation({ url, expiresAt }: { url: string; expiresAt: string }) {
  const [message, setMessage] = useState("");
  const [sharing, setSharing] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const lock = useRef(false);
  async function share(native: boolean) {
    if (lock.current) return;
    if (Date.parse(expiresAt) <= Date.now()) {
      setMessage("만료된 링크예요. 초대창을 닫고 다시 확인하세요.");
      return;
    }
    lock.current = true;
    setSharing(true);
    setMessage("");
    try {
      if (native && navigator.share) {
        try {
          await navigator.share({
            title: "풋링크 경기 초대",
            text: "경기를 확인하고 참가를 신청해 주세요. 신규 가입은 만 19세 이상만 가능해요.",
            url,
          });
          return;
        } catch (error) {
          if (error instanceof Error && error.name === "AbortError") return;
        }
      }
      if (!field.current || Date.parse(expiresAt) <= Date.now()) return;
      await navigator.clipboard.writeText(url);
      setMessage("가입 링크를 복사했어요. 초대할 분에게만 보내세요.");
    } catch {
      field.current?.focus();
      field.current?.select();
      setMessage("자동 복사가 안 돼요. 위 링크를 길게 눌러 직접 복사하세요.");
    } finally {
      lock.current = false;
      setSharing(false);
    }
  }
  return (
    <section className="space-y-2">
      <p className="font-semibold">이 창을 닫으면 주소를 다시 볼 수 없어요. 초대할 분에게만 보내세요.</p>
      <input ref={field} aria-label="경기 가입 링크" readOnly value={url} autoComplete="off" spellCheck={false}
        onFocus={event => event.currentTarget.select()}
        className="min-h-12 w-full min-w-0 rounded-xl border border-[#ccd5e5] bg-white px-3 text-base" />
      <div className="grid gap-2 min-[400px]:grid-cols-2">
        <Button type="button" disabled={sharing} className="gap-2" onClick={() => share(true)}>
          <Share2 aria-hidden size={17} />가입 링크 공유
        </Button>
        <Button type="button" disabled={sharing} className="gap-2" variant="secondary" onClick={() => share(false)}>
          <Copy aria-hidden size={17} />가입 링크 복사
        </Button>
      </div>
      <p role="status" className="font-semibold text-[#17389f] empty:hidden">{message}</p>
    </section>
  );
}

// Rotating releases this link's unused reservations and reserves the new amount atomically.
function selectable(result: HostLinkResult) {
  if (result.status === "active") return Math.min(10, result.unreserved + result.capacity - result.joined);
  return result.status === "inactive" ? Math.min(10, result.unreserved) : 0;
}

function HostInvite({ matchId }: { matchId: string }) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<HostLinkResult | null>(null);
  const [limit, setLimit] = useState(5);
  const [reviewed, setReviewed] = useState(false);
  const [currentReview, setCurrentReview] = useState(0);
  const [pending, setPending] = useState<HostLinkAction | null>(null);
  const serial = useRef(0);
  const inFlight = useRef(false);

  function close() {
    serial.current++;
    setOpen(false);
    setReviewed(false);
    setResult(null);
  }
  async function run(action: HostLinkAction) {
    if (inFlight.current) return;
    const issue = action === "create" || action === "rotate";
    if (issue && (!result || limit < 1 || limit > selectable(result))) return;
    if (action === "create" && result?.status !== "inactive") return;
    if (action === "rotate" && (result?.status !== "active" ||
        !window.confirm(`이전 링크는 즉시 만료돼요. 남은 가입 예약을 해제하고 새로 ${limit}명을 예약할까요?`))) return;
    if (action === "revoke" && !window.confirm(confirmStop)) return;
    inFlight.current = true;
    const request = ++serial.current;
    const revision = action === "rotate" && result?.status === "active" ? result.revision : null;
    setPending(action);
    setResult(null);
    const next = await hostGameLink(matchId, action, issue ? limit : 5, revision).catch(() => failed);
    inFlight.current = false;
    setPending(null);
    if (request !== serial.current) return;
    setLimit(Math.min(5, selectable(next)));
    if (next.status === "review") {
      setCurrentReview(request);
      setReviewed(false);
    }
    setResult(next);
  }

  const expiresAt = result && "expiresAt" in result ? result.expiresAt : null;
  useEffect(() => {
    if (!open) return;
    window.addEventListener("pagehide", close);
    const timer = expiresAt ? window.setTimeout(close, Math.max(0, Date.parse(expiresAt) - Date.now())) : undefined;
    return () => {
      window.removeEventListener("pagehide", close);
      window.clearTimeout(timer);
    };
  }, [open, expiresAt]);

  return (
    <Sheet open={open} onOpenChange={next => {
      if (!next) return close();
      if (inFlight.current) return;
      setOpen(true);
      void run("status");
    }}>
      <SheetTrigger asChild>
        <Button type="button" disabled={!!pending} className="mt-2 w-full gap-2">
          <UserPlus size={17} aria-hidden />초대 링크 공유
        </Button>
      </SheetTrigger>
      <SheetContent className="break-keep text-sm leading-6">
        <SheetTitle className="pr-8 text-[21px] font-extrabold tracking-tight">초대 링크 공유</SheetTitle>
        <SheetDescription className="mt-2 text-[#495871]">
          가입이 열려 있으면 일반 경기 링크로도 가입할 수 있어요. 이 링크는 만 19세 이상 신규 회원의 가입 자리를 미리 확보해요. 경기 자리는 예약되지 않으며, 참가 신청과 모집자 확정이 따로 필요해요.
        </SheetDescription>
        <div className="mt-4 min-w-0 space-y-3">
          {!result && <p role="status" className="rounded-xl bg-[#f4f6fa] p-4">
            {pending === "status" ? "가입 링크 확인 중…" : pending === "revoke" ? "가입 링크 중지 중…" : "가입 링크 발급 중…"}
          </p>}
          {result?.status === "review" && (
            <section key={result.version} className="space-y-3">
              <div className="space-y-1 rounded-xl bg-[#edf1ff] p-3 text-[#17389f] wrap-anywhere">
                <p className="font-extrabold">{result.title}</p>
                <p>{result.address}</p>
                <p className="font-semibold">{result.schedule}</p>
              </div>
              <p>예약 내역과 위 정보를 대조해 주세요. 참가자에게는 모집자인 운영자가 직접 확인했다고 표시돼요.</p>
              <ReviewBooking id={matchId} version={result.version} verified={false} onVerified={() => {
                if (serial.current !== currentReview) return;
                setReviewed(true);
                void run("status");
              }} />
            </section>
          )}
          {reviewed && result && result.status !== "review" && <p role="status" className="font-semibold text-[#17389f]">내 경기의 대관 확인을 저장했어요.</p>}
          {result?.status === "operatorClosed" && <>
            <p role="status" className={warning}>
              신규 가입이 닫혀 있어요. 운영자 도구에서 출시 전 확인을 마치고 가입을 연 뒤 이 경기로 돌아와 주세요.
            </p>
            <Button asChild className="w-full"><Link href="/ops#launch-checks" prefetch={false}>운영자 도구에서 가입 설정 확인</Link></Button>
            <Button type="button" variant="secondary" className="w-full" onClick={() => run("status")}>다시 조회</Button>
          </>}
          {result?.status === "error" && <>
            <p role="alert" className={warning}>{result.message}</p>
            <Button type="button" className="w-full" variant="secondary" onClick={() => run("status")}>다시 조회</Button>
          </>}
          {result?.status === "revoked" && <>
            <p role="status">이 경기의 가입 링크를 중지했어요.</p>
            <Button type="button" className="w-full" variant="secondary" onClick={() => run("status")}>다시 조회</Button>
          </>}
          {result && "unreserved" in result && <>
            <div role="status" className="space-y-1 rounded-xl bg-[#edf1ff] p-3 text-[#17389f]">
              <p className="flex flex-wrap items-center gap-2 text-base font-extrabold">
                <Link2 size={17} aria-hidden />신규 가입 {result.unreserved}명 추가 예약 가능
              </p>
              {"expiresAt" in result && <>
                <p>이 링크로 {result.joined}명 가입 · {result.capacity - result.joined}명 예약 중</p>
                <p className="font-semibold">{shortDate(result.expiresAt)}까지 유효</p>
              </>}
            </div>
            {result.status === "created" ? <Invitation url={result.url} expiresAt={result.expiresAt} /> : <>
              {result.status === "active" &&
                <p className={warning}>재발급하면 기존 주소는 만료돼요. 현재 예약한 {result.capacity - result.joined}명까지 포함해 인원을 다시 선택하세요.</p>}
              <label className="flex flex-wrap items-center justify-between gap-2 font-bold">
                신규 가입 인원
                <select aria-label="신규 가입 인원" className="min-h-12 min-w-24 rounded-xl border border-[#ccd5e5] bg-white px-3 text-base"
                  value={limit} onChange={event => setLimit(Number(event.currentTarget.value))}>
                  {Array.from({ length: 10 }, (_, i) => i + 1).map(n =>
                    <option key={n} value={n} disabled={n > selectable(result)}>{n}명</option>)}
                </select>
              </label>
              <div className="space-y-1 text-sm text-[#495871]">
                <p>발급 후 최대 3일간, 경기 시작 전까지만 유효해요. 경기 수정·취소·보류 시 만료돼요.</p>
                <p>모집자당 동시 사용은 2개, 발급은 재발급 포함 1시간에 5번까지 가능해요.</p>
              </div>
              <Button type="button" className="w-full" onClick={() => run(result.status === "active" ? "rotate" : "create")}>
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
  const lock = useRef(false);
  async function revoke() {
    if (lock.current || !window.confirm(confirmStop)) return;
    lock.current = true;
    setPending(true);
    setMessage("");
    const result = await hostGameLink(matchId, "revoke").catch(() => failed);
    lock.current = false;
    setPending(false);
    setMessage(result.status === "revoked" ? "현재 유효한 모집자 초대 링크가 없어요."
      : result.status === "error" ? result.message : "링크 상태를 다시 확인하세요.");
  }
  return (
    <div>
      <Button type="button" variant="secondary" disabled={pending} onClick={revoke} className="text-[#a32d26]">
        {pending ? "중지 중…" : "이 경기 모집자가 만든 가입 링크 중지"}
      </Button>
      <p role="status" className="mt-1 text-sm empty:hidden">{message}</p>
    </div>
  );
}
