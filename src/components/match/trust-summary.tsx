"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { isDemoDataSource } from "@/lib/app-config";
import { createBrowserSupabaseClient, getBrowserAuthUser } from "@/lib/supabase/browser";

type Context = { matchId: string; requestId?: string };
type Stats = { completed: number; rate: number };
const button = "inline-flex min-h-11 items-center text-left text-sm font-bold text-[#244ff1] disabled:text-muted";

function SummaryDetails({ matchId, requestId }: Context) {
  const [record, setRecord] = useState<Stats | null | "loading" | "error">("loading");
  useEffect(() => {
    let active = true;
    async function load() {
      const { data, error } = await createBrowserSupabaseClient().rpc("trust_summary", {
        p_match: matchId, p_request: requestId ?? null,
      }).abortSignal(AbortSignal.timeout(5000));
      if (!active) return;
      if (error) throw error;
      if (data === null) return setRecord(null);
      if (!Number.isSafeInteger(data.completed) || data.completed < 0 ||
          !Number.isInteger(data.rate) || data.rate < 0 || data.rate > 100) throw new Error();
      setRecord({ completed: data.completed, rate: data.rate });
    }
    void load().catch(() => { if (active) setRecord("error"); });
    return () => { active = false; };
  }, [matchId, requestId]);

  return (
    <div role="status" className="mb-2 space-y-1 rounded-xl bg-[#f3f6fb] p-3 text-sm leading-5 text-[#475569]">
      {record === "loading" ? "기록을 확인하고 있어요."
        : record === "error" ? "기록을 불러오지 못했어요. 잠시 후 다시 열어 주세요."
        : !record ? "지금 공유된 기록이 없어요. 기록이 없어도 신청과 수락은 가능해요."
        : <>
          <p className="font-bold tabular-nums text-[#101828]">
            {requestId ? "출석" : "진행"} {record.completed}경기 · {requestId ? "무단 불참률" : "전체 취소율"} {record.rate}%
          </p>
          <p>{requestId ? "참가 확정 후 출석이나 무단 불참이 기록된 경기가 기준이에요."
            : "실제 출석자가 있는 경기와 참가 확정 후 모집자가 전체 취소한 경기가 기준이에요."}</p>
          <p>확인된 경기가 5건 이상일 때만 표시해요. 정정 검토 중인 기록은 제외해요.</p>
        </>}
    </div>
  );
}

// Load only on demand. Closing, switching matches or leaving the tab clears
// the result so a later expansion always rechecks eligibility and consent.
export function TrustSummary({ matchId, requestId }: Context) {
  const [opened, setOpened] = useState("");
  const key = matchId + "/" + (requestId ?? "");
  const expanded = opened === key;
  useEffect(() => {
    if (!expanded) return;
    function close() { setOpened(""); }
    document.addEventListener("visibilitychange", close);
    const timer = window.setTimeout(close, 60000);
    return () => {
      document.removeEventListener("visibilitychange", close);
      window.clearTimeout(timer);
    };
  }, [expanded]);
  if (isDemoDataSource()) return null;
  return (
    <div className="min-w-0">
      <button type="button" aria-expanded={expanded} className={button} onClick={() => setOpened(expanded ? "" : key)}>
        {requestId ? "신청자" : "모집자"} 최근 90일 기록 {expanded ? "접기" : "보기"}
      </button>
      {expanded && <SummaryDetails key={key} matchId={matchId} requestId={requestId} />}
    </div>
  );
}

async function sharing(value: boolean | null, expectedOwner?: string) {
  const user = await getBrowserAuthUser();
  if (!user || (expectedOwner && user.id !== expectedOwner)) throw new Error();
  const { data, error } = await createBrowserSupabaseClient().rpc("trust_sharing", { p_enabled: value })
    .abortSignal(AbortSignal.timeout(5000));
  if (error || typeof data !== "boolean" || (value !== null && value !== data)) throw new Error();
  return { enabled: data, owner: user.id };
}

export function TrustSharing() {
  const [current, setCurrent] = useState<{ enabled: boolean; owner: string } | null>(null);
  const [error, setError] = useState(false);
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const demo = isDemoDataSource();
  useEffect(() => {
    if (demo) return;
    let active = true;
    void sharing(null).then(row => { if (active) setCurrent(row); })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [demo]);

  async function change() {
    if (lock.current) return;
    lock.current = true;
    setSaving(true);
    try {
      setCurrent(await sharing(error || !current ? null : !current.enabled, current?.owner));
      setError(false);
    } catch {
      setError(true);
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }

  if (demo) return null;
  return (
    <section className="surface-card min-w-0 space-y-2 px-4 py-4 text-sm leading-6 sm:px-6">
      <h2 className="text-base font-extrabold">최근 90일 경기 기록 공유
        {!error && current && (current.enabled ? " · 켜짐" : " · 꺼짐")}</h2>
      <p>참가와 수락을 결정할 때 참고하는 선택 사항이에요. 동의하지 않아도 신청과 모집을 할 수 있어요.</p>
      <ul className="list-disc space-y-1 pl-5 text-[#475569]">
        <li>내 신청을 검토하는 모집자에게 출석 경기 수와 무단 불참률을 보여줘요.</li>
        <li>내 모집에 신청할 수 있는 회원에게 진행 경기 수와 전체 취소율을 보여줘요.</li>
      </ul>
      <p className="text-muted">동의 전 경기를 포함한 최근 90일 중 각 항목에 확인된 경기가 5건 이상일 때만 표시해요.
        경기 종료와 기록 후 각각 24시간이 지나야 반영되며 정정 검토 중인 기록은 제외해요.
        언제든 공유를 끄면 새 조회가 중단돼요.</p>
      <div className="flex flex-wrap items-center gap-x-5">
        {current || error ? <button type="button" className={button} disabled={saving} onClick={change}>
          {saving ? "확인 중…" : error ? "다시 확인" : current?.enabled ? "공유 끄기" : "동의하고 기록 공유하기"}
        </button> : <span role="status">설정을 확인하고 있어요.</span>}
        <Link href="/attendance#mine" className="inline-flex min-h-11 items-center underline">내 출석 확인·정정</Link>
      </div>
      {error && <p role="alert">설정을 확인하지 못했어요. 로그인 상태를 확인한 후 다시 확인해 주세요.</p>}
    </section>
  );
}
