"use client";

import { ReportTrouble } from "@/components/app/report-trouble";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useEffect, useRef, useTransition } from "react";
import { RefreshCw, WifiOff } from "lucide-react";
import { signalLaunch } from "@/lib/launch-events";
import { trackBeta } from "@/lib/beta-events";
import { Wordmark } from "@/components/app/wordmark";

export function RetryPanel({ feed = false, reset }: { feed?: boolean; reset?: () => void }) {
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const reported = useRef(false);
  useEffect(() => {
    if (reported.current) return;
    reported.current = true;
    signalLaunch("screen_error");
    if (feed) trackBeta("feed_error");
  }, [feed]);

  return (
    <div className="mx-auto max-w-[480px] pt-4 text-center">
      <Link href="/" className="text-[#101828]"><Wordmark /></Link>
      <section className="surface-card mt-8 rounded-[20px] px-5 py-10" role="alert">
        <WifiOff className="mx-auto mb-5 text-[#556277]" size={34} />
        <h1 className="text-xl font-bold">{feed ? "경기 목록을 불러오지 못했어요" : "화면을 불러오지 못했어요"}</h1>
        <p className="mt-2 mb-7 text-[15px] text-[#556277]">잠시 후 다시 시도해 주세요.</p>
        <button
          type="button"
          disabled={pending}
          onClick={() => startTransition(() => {
            router.refresh();
            reset?.();
          })}
          className="mx-auto flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-[#244ff1] px-7 font-bold text-white disabled:opacity-70"
        >
          <RefreshCw size={17} className={pending ? "animate-spin" : ""} />
          {pending ? "불러오는 중" : "다시 시도"}
        </button>
        <Link href="/" className="mt-3 inline-flex min-h-11 items-center justify-center px-4 text-sm font-semibold text-[#556277] underline underline-offset-4">첫 화면으로 돌아가기</Link>
        <ReportTrouble area="screen" />
      </section>
    </div>
  );
}
