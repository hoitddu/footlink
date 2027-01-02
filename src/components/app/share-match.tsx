"use client";

import { Share2 } from "lucide-react";
import { useState } from "react";

export function ShareMatch({ matchId, title }: { matchId: string; title: string }) {
  const [message, setMessage] = useState("");
  const [manualUrl, setManualUrl] = useState("");
  // A locally created demo listing is only available in the creator's browser.
  if (/^match-\d+-/.test(matchId)) return null;

  async function share() {
    const destination = new URL(`/match/${encodeURIComponent(matchId)}`, window.location.origin);
    if (process.env.NEXT_PUBLIC_FOOTLINK_AGGREGATES === "true") destination.searchParams.set("via","share");
    const url = destination.href;
    setMessage("");
    setManualUrl("");
    if (navigator.share) {
      try {
        await navigator.share({ title: "풋링크 경기", url });
        return;
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") return;
      }
    }

    try {
      await navigator.clipboard.writeText(url);
      setMessage("경기 링크를 복사했어요.");
    } catch {
      setManualUrl(url);
      setMessage("아래 링크를 길게 눌러 복사하세요.");
    }
  }

  return (
    <div>
      <button type="button" onClick={share} aria-label={`${title} 경기 공유하기`}
        className="inline-flex min-h-11 items-center gap-2 rounded-xl px-1 text-sm font-bold text-[#2044d4] hover:underline">
        <Share2 size={16} aria-hidden="true" />경기 공유하기 · 가입 초대 제외
      </button>
      <p role="status" className="text-sm text-[#556277]">{message}</p>
      {manualUrl && <input readOnly aria-label="경기 링크" className="mt-2 min-h-11 w-full min-w-0 rounded-xl border px-2"
        value={manualUrl} onFocus={(event) => event.currentTarget.select()} />}
    </div>
  );
}
