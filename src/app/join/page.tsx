import { ReportTrouble } from "@/components/app/report-trouble";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { GroupEntry } from "@/components/profile/group-entry";
import { socialProviders } from "@/lib/social-config";
import { publicMailbox } from "@/lib/support-email";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "경기 남부에서 같이 뛰어요 | 풋링크",
  description: "경기 남부 축구·풋살 경기를 둘러보고 함께 뛰어 보세요.",
  referrer: "same-origin", robots: { index: false, follow: false },
  openGraph: {
    title: "풋링크에서 같이 뛰어요 ⚽",
    description: "경기 남부 축구·풋살 경기 초대장 · 경기를 먼저 둘러보세요.",
    images: ["/og-share-v4.jpg"],
  },
};

export default function Join() {
  const email = publicMailbox(process.env);
  return <main className="min-h-dvh bg-[#f0f4fa] px-3 pb-10 pt-3 text-[#101828] sm:pt-12">
    <div className="mx-auto w-full max-w-[456px]">
      <article className="overflow-hidden rounded-[26px] bg-white shadow-[0_16px_50px_#10182812]">
        <header className="relative isolate overflow-hidden bg-[#0b1932] bg-[url(/kickoff-1080.webp)] bg-cover bg-center px-5 py-6 text-white sm:px-7">
          <div aria-hidden className="absolute inset-0 -z-10 bg-linear-to-r from-[#06152bf5] via-[#081739ab] to-transparent"/>
          <p className="flex items-center gap-2 text-[13px] font-extrabold tracking-wide">
            <span className="text-base font-black italic tracking-tighter text-[#c4fa35]">FOOTLINK</span>
            <span className="border-l border-white/35 pl-2">경기 남부 · 축구와 풋살</span>
          </p>
          <h1 className="mt-7 text-[29px] font-extrabold leading-tight tracking-tight">같이 뛰어요!</h1>
          <p className="mt-1 text-sm font-medium">친구가 보낸 풋링크 초대장</p>
        </header>
        <section className="space-y-4 break-keep px-5 py-6 text-sm leading-6 sm:px-7">
          <Suspense fallback={<p role="status">초대를 확인하고 있어요.</p>}>
            <GroupEntry providers={socialProviders().filter(provider => provider === "kakao")} />
          </Suspense>
        </section>
      </article>
      <ReportTrouble area="join" />
      <footer className="mt-3 flex flex-wrap items-center justify-center gap-x-6 text-sm font-semibold text-[#455470]">
        <Link href="/home" prefetch={false} className="py-3">경기 둘러보기</Link>
        <Link href="/account" prefetch={false} className="py-3">내 계정</Link>
        {email && <a className="py-3" href={"mailto:" + email}>문의하기</a>}
      </footer>
    </div>
  </main>;
}
