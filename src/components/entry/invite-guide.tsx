import Link from "next/link";
import { useEffect, useState } from "react";
import { getInviteWindowAction } from "@/app/actions/account";
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { isDemoDataSource } from "@/lib/app-config";

function Availability() {
  const [status, setStatus] = useState<"loading" | "open" | "closed" | "error">("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (isDemoDataSource()) return;
    let active = true;
    void getInviteWindowAction().then(
      open => { if (active) setStatus(open ? "open" : "closed"); },
      () => { if (active) setStatus("error"); },
    );
    return () => { active = false; };
  }, [attempt]);

  if (isDemoDataSource()) return <p>예시 화면에서는 초대 코드를 입력하지 않아요.</p>;
  if (status === "loading") return <p role="status">신규 초대 여부를 확인하고 있어요.</p>;
  if (status === "error") return <>
    <p role="alert">초대 상태를 확인하지 못했어요.</p>
    <button type="button" className="min-h-11 font-bold text-accent" onClick={() => {
      setStatus("loading");
      setAttempt(value => value + 1);
    }}>다시 확인하기</button>
  </>;
  return status === "open" ? (
    <Link href="/create" prefetch={false} className="flex min-h-12 items-center justify-center rounded-xl bg-accent px-4 font-bold text-white">초대 코드 입력</Link>
  ) : <p>지금은 신규 초대를 받지 않아요.</p>;
}

export function InviteGuide() {
  return (
    <Sheet>
      <SheetTrigger>회원 초대 안내</SheetTrigger>
      <SheetContent>
        <SheetTitle className="text-xl font-extrabold">회원 초대 안내</SheetTitle>
        <SheetDescription className="mt-2 mb-5 leading-relaxed text-muted">
          단톡방에서 초대 링크를 받았다면 그 링크를 열고 간편 로그인하세요. 코드를 따로 입력할 필요가 없어요. 누구나 경기를 둘러볼 수 있어요. 일반 가입이 열리면 초대 코드 없이도 가입할 수 있어요. 참가 신청과 용병 모집은 만 19세 이상 회원만 가능해요.
        </SheetDescription>
        <div className="rounded-2xl bg-surface-muted p-4 font-semibold"><Availability /></div>
        {!isDemoDataSource() &&
          <Link className="mt-2 flex min-h-12 items-center font-bold text-accent" href="/account" prefetch={false}>기존 회원 로그인</Link>}
      </SheetContent>
    </Sheet>
  );
}
