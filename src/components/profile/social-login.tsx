"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";
import { isSignupPath } from "@/lib/open-signup";
import type { SocialProvider } from "@/lib/social-config";

const subscribe = () => () => {};
const inApp = () => /KAKAOTALK|Instagram|FBAN|FBAV|NAVER\(inapp|; wv\)/i.test(navigator.userAgent);

function failureText(reason: string | null) {
  switch (reason) {
    case "cancelled": return "로그인을 취소했어요. 원할 때 다시 시작할 수 있어요.";
    case "session": return "이미 로그인된 계정이 있어요. 계정 화면에서 먼저 확인해 주세요.";
    case "email": return "인증된 이메일이 필요해요. 이메일 제공에 동의하거나 다른 계정으로 시도해 주세요.";
    case "busy": return "로그인 요청이 몰렸어요. 이 화면에서 1분 정도 기다린 뒤 다시 로그인해 주세요.";
    case "failed": return "로그인을 마치지 못했어요. 같은 브라우저에서 다시 시도해 주세요.";
    default: return null;
  }
}

export function SocialLogin({ providers, returnTo, fallbackUrl }: {
  providers: SocialProvider[];
  returnTo: string;
  fallbackUrl?: string;
}) {
  const embedded = useSyncExternalStore(subscribe, inApp, () => null);
  const error = failureText(useSearchParams().get("social"));
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const lock = useRef(false);

  useEffect(() => {
    function restore() {
      lock.current = false;
      setPending(false);
    }
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, []);

  async function copy() {
    try {
      const link = new URL(fallbackUrl ?? (isSignupPath(returnTo) ? returnTo : location.pathname), location.origin);
      if (link.origin !== location.origin) throw new Error();
      await navigator.clipboard.writeText(link.href);
      setNotice("복사했어요. Safari나 Chrome 주소창에 붙여 넣어 주세요.");
    } catch {
      setNotice("메시지의 원래 링크를 길게 눌러 복사한 뒤 Safari나 Chrome에서 열어 주세요.");
    }
  }

  if (!providers.length && !error) return null;
  return (
    <section aria-label="간편 로그인" className="space-y-3 text-sm leading-6 text-[#42526a]">
      {error && <p role="alert" className="rounded-xl bg-[#fff0e9] p-3 text-[#923415]">{error}</p>}
      {providers.map(provider => {
        if (provider === "google" && embedded !== false) return null;
        const kakao = provider === "kakao";
        return (
          <form key={provider} method="post" action="/auth/start" onSubmit={event => {
            if (lock.current) return event.preventDefault();
            lock.current = true;
            setPending(true);
          }}>
            <input type="hidden" name="provider" value={provider} />
            <input type="hidden" name="returnTo" value={returnTo} />
            <Button type="submit" variant="secondary" disabled={pending}
              className={kakao ? "w-full border-transparent bg-[#FEE500] text-[#191919] hover:bg-[#f4dc00]" : "w-full"}>
              {kakao ? "카카오로 계속하기" : "Google로 계속하기"}
            </Button>
          </form>
        );
      })}
      {embedded && providers.length > 0 && (
        <div className="space-y-2 rounded-xl bg-[#f2f5ff] p-3">
          <p>{providers.includes("google")
            ? "Google 로그인은 Safari나 Chrome에서 진행해 주세요."
            : "카카오 로그인이 열리지 않으면 Safari나 Chrome에서 다시 시도해 주세요."}</p>
          <Button type="button" variant="secondary" className="w-full" onClick={copy}>
            {fallbackUrl ? "초대 링크 복사" : "로그인 링크 복사"}
          </Button>
          {notice && <p role="status">{notice}</p>}
        </div>
      )}
      {providers.length > 0 && (
        <p>처음 로그인하면 인증된 이메일로 계정이 만들어져요. 로그인만으로 경기 신청이나 모집이 등록되지는 않아요.{" "}
          <Link href="/privacy" target="_blank" rel="noopener noreferrer" className="font-semibold text-[#244ff1] underline underline-offset-2">개인정보 처리 안내</Link>
        </p>
      )}
    </section>
  );
}
