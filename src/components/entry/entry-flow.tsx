import Link from "next/link";
import { ArrowRight, MapPin, Plus } from "lucide-react";

import { Wordmark } from "@/components/app/wordmark";

export function EntryFlow() {
  return (
    <main className="entry">
      <div className="entry-content">
        <header className="flex items-center justify-between text-white">
          <Wordmark />
          <span className="flex items-center gap-1.5 text-[15px] font-semibold">
            <MapPin size={17} className="text-[#c5fb5c]" />수원
          </span>
        </header>
        <div className="entry-intro">
          <h1 className="text-[clamp(2.35rem,11vw,3.6rem)] leading-[1.13] font-black tracking-[-0.06em]">
            오늘, 수원에서<br />
            <span className="text-[#c5fb5c]">같이 뛸까요?</span>
          </h1>
          <p className="mt-4 text-[clamp(1rem,4vw,1.22rem)] font-medium text-white/90">
            풋살·축구 경기를 찾고 용병으로 함께해요.
          </p>
        </div>
        <div className="entry-actions grid gap-2">
          <Link href="/home" className="flex min-h-16 items-center justify-between rounded-2xl bg-[#c5fb5c] px-6 text-xl font-extrabold text-[#092e27] transition hover:bg-[#dcff99] active:scale-[.99]">
            경기 찾기 <ArrowRight size={25} strokeWidth={2.5} />
          </Link>
          <Link href="/create" prefetch={false} className="flex min-h-14 items-center justify-center gap-2 rounded-2xl text-[17px] font-bold text-white hover:bg-white/10">
            <Plus size={19} />용병 모집하기
          </Link>
        </div>
      </div>
    </main>
  );
}
