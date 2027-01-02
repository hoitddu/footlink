"use client";
import { useEffect, useRef, useState } from "react";
import { Activity, RefreshCw } from "lucide-react";
import { launchSnapshot } from "@/app/actions/monitor";

type Snapshot = NonNullable<Awaited<ReturnType<typeof launchSnapshot>>>;
const enabled = process.env.NEXT_PUBLIC_FOOTLINK_AGGREGATES === "true";
const number = (n: number) => enabled ? n + "회" : "꺼짐";

function response(s: Snapshot) {
  const v = s.signals;
  if (s.critical) return "미처리 중대 신고가 있어요. 해당 경기의 제한 여부를 확인하고 신고를 검토하세요.";
  if (v.feedback_join || v.feedback_account || v.feedback_screen) return "사용자가 불편을 알렸어요. 아래 단계별 신고 건수를 확인하고 휴대폰에서 직접 재현하세요.";
  if (!enabled) return "";
  if (v.signup_error || v.lookup_error) return "초대 확인 또는 가입 오류가 감지됐어요. 원본 링크로 재현하고 반복되면 신규 가입을 중지하세요.";
  if (v.login_error || (v.login >= 3 && !v.form && !s.signups)) return "로그인 복귀를 점검하세요. 카카오 인증과 외부 브라우저에서 같은 링크를 테스트하세요.";
  if (v.screen_error || v.publish_error || v.request_error)
    return "화면·모집·신청 중 문제가 보고됐어요. 해당 흐름을 확인하고 최근 배포와 대조하세요.";
  if (v.closed >= 3) return "가입이 막힌 방문이 반복돼요. 링크 만료와 잔여 정원을 확인하세요.";
  return "";
}

export function LaunchMonitor() {
  const [snapshot, setSnapshot] = useState<Snapshot | null | undefined>();
  const [counter, refresh] = useState(0);
  const [pending, setPending] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    let alive = true;
    async function update() {
      if (document.hidden || lock.current) return;
      lock.current = true;
      setPending(true);
      try {
        const status = await launchSnapshot().catch(() => null);
        if (alive) setSnapshot(status);
      } finally { lock.current = false; if (alive) setPending(false); }
    }
    void update();
    const id = window.setInterval(update, 30_000);
    document.addEventListener("visibilitychange", update);
    return () => { alive = false; clearInterval(id); document.removeEventListener("visibilitychange", update); };
  }, [counter]);

  const issue = snapshot === null ? "현재 상태를 확인하지 못했어요. 운영자 로그인과 서버 연결을 점검하세요." : snapshot ? response(snapshot) : "";
  const v = snapshot?.signals;
  return <section aria-label="출시 현황" className="surface-card space-y-3 p-4 text-sm leading-6 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 text-lg font-extrabold"><Activity size={20} aria-hidden />출시 현황 · 최근 15분</h2>
      <button type="button" disabled={pending} className="flex min-h-11 items-center gap-1.5 font-bold text-[#1946cc]" onClick={() => refresh(n => n+1)}>
        <RefreshCw aria-hidden size={16} className={pending ? "animate-spin motion-reduce:animate-none" : ""}/>지금 확인
      </button>
    </div>
    {issue && <p role="alert" className="rounded-xl bg-[#fff0e9] p-3 font-bold text-[#8e3210]">{issue}</p>}
    {snapshot === undefined && <p role="status">운영 상태를 확인하고 있어요.</p>}
    {snapshot && v && <>
      <p className="font-semibold">{snapshot.open ? "초대 가입 허용 · 링크 유효 여부는 별도 확인" : snapshot.recruiting ? "정원 또는 운영 조건으로 보류" : "신규 가입 중지"} · 미처리 중대 신고 {snapshot.critical}건</p>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[["로그인 화면", number(v.link)], ["로그인 시도", number(v.login)], ["프로필 진입", number(v.form)], ["단체 가입", snapshot.signups+"명"]].map(([name,value]) =>
          <div key={name} className="rounded-xl bg-[#f3f6fa] p-3"><dt>{name}</dt><dd className="text-xl font-extrabold tabular-nums">{value}</dd></div>)}
      </dl>
      <p className="font-semibold">불편 신고 · 초대 {v.feedback_join}건 · 계정 {v.feedback_account}건 · 화면 {v.feedback_screen}건</p>
      {enabled ? <>
        <p>초대 제한 {v.closed} · 조회 오류 {v.lookup_error} · 인증 오류 {v.login_error} · 가입 오류 {v.signup_error} · 화면 오류 {v.screen_error} · 모집 실패 {v.publish_error} · 신청 실패 {v.request_error}</p>
        <p className="text-[#56667d]">단체 가입은 DB 기준입니다. 나머지 방문·오류 집계는 중복과 누락이 가능하므로 실제 동작을 확인한 뒤 조치하세요.</p>
      </> : <p>익명 집계가 꺼져 있어 방문과 오류 횟수는 알 수 없어요. 단체 가입과 중대 신고는 DB에서 확인합니다.</p>}
      <p className="text-[#56667d]">한국 시간 {new Date(snapshot.at).toLocaleTimeString("ko-KR",{timeZone:"Asia/Seoul"})} 기준 · 이 화면을 보고 있을 때 30초마다 갱신</p>
    </>}
  </section>;
}
