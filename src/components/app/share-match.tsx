"use client";

import { ClipboardCopy, Share2 } from "lucide-react";
import { useState } from "react";

import type { Match } from "@/lib/types";
import { publicMatchUrl, recruitmentCopy } from "@/lib/recruitment-copy";

export function ShareMatch({ match }: { match: Match }) {
  const { id: matchId, title } = match;
  const [manualCopy, setManualCopy] = useState("");
  const [message, setMessage] = useState("");
  const [manualUrl, setManualUrl] = useState("");
  // A locally created demo listing is only available in the creator's browser.
  if (/^match-\d+-/.test(matchId)) return null;

  async function copyPost() {
    const text = recruitmentCopy(match, window.location.origin);
    setManualUrl("");
    setManualCopy("");
    if (!text) {
      setMessage("지금은 모집할 수 없는 경기예요.");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setMessage("모집글을 복사했어요. 카카오톡에 붙여넣으세요.");
    } catch {
      setManualCopy(text);
      setMessage("아래 모집글을 길게 눌러 복사하세요.");
    }
  }

  async function share() {
    const url = publicMatchUrl(window.location.origin, matchId);
    setManualCopy("");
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
    <div className="flex flex-wrap gap-2">
      <button type="button" onClick={share} aria-label={`${title} 경기 공유하기`}
        className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-accent-soft px-3 text-sm font-bold text-accent hover:underline">
        <Share2 size={16} aria-hidden="true" />경기 공유하기
      </button>
      <button type="button" onClick={copyPost}
        className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-accent-soft px-3 text-sm font-bold text-accent hover:underline">
        <ClipboardCopy size={16} aria-hidden="true" />카톡 모집글 복사
      </button>
      {manualCopy && <textarea aria-label="카톡 모집글" readOnly rows={9} value={manualCopy}
        className="w-full rounded-xl border p-3 text-sm" onFocus={event => event.currentTarget.select()} />}
      <p role="status" className="w-full text-sm text-muted empty:hidden">{message}</p>
      {manualUrl && <input readOnly aria-label="경기 링크" className="mt-2 min-h-11 w-full min-w-0 rounded-xl border px-2"
        value={manualUrl} onFocus={(event) => event.currentTarget.select()} />}
    </div>
  );
}
