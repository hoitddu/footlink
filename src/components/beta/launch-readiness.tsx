import Link from "next/link";
import { MapPinned, ShieldCheck } from "lucide-react";
import { ExpandRow } from "@/components/beta/expand-row";
import { DIRECT_CAPACITY, gates, minimumOperators, requiredChecks, type Dashboard } from "@/lib/beta-safety";
import { incompletePolicy, policyLabels } from "@/lib/support-email";
import { createServerSupabaseClient } from "@/lib/supabase/server";

function count(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function LaunchReadiness({ model }: { model: Dashboard }) {
  const { control, checks } = model;
  const staff = count(model.verified_operators);
  const urgent = count(model.open_critical);
  const missing = incompletePolicy(process.env);
  // Before launch, show the solo checklist without changing the actual rollout mode.
  const direct = control.direct_release === true ||
    (!control.recruiting && !control.pilot && (!control.stage || staff === 1 || control.seats === DIRECT_CAPACITY));
  const minimum = minimumOperators(direct);
  const seats = direct ? DIRECT_CAPACITY : control.stage || 5;
  const required = requiredChecks(seats, direct);
  const due = required.filter(key => !checks[key]?.trim());
  const rows = [
    { label: "공개 안내", detail: missing.length ? missing.map(key => policyLabels[key]).join(" · ") + " 확인 필요" : "필수 5개 항목 입력됨", ok: !missing.length },
    { label: "운영 인력", detail: staff === null ? "확인 불가" : `이메일 인증 계정 ${staff}개 · 최소 ${minimum}개`, ok: staff !== null && staff >= minimum },
    { label: "중대 신고", detail: urgent === null ? "확인 불가" : `미해결 ${urgent}건`, ok: urgent === 0 },
  ];
  return (
    <section className="surface-card min-w-0 space-y-3 p-4 text-sm leading-6 sm:p-6">
      <h2 className="flex flex-wrap items-center justify-between gap-2 text-[18px] font-extrabold">
        {direct ? "바로 출시 준비" : seats + "인 초대 준비"}
        <span className="text-[15px] font-bold text-[#1946cc]">필수 증빙 {required.length - due.length} / {required.length}</span>
      </h2>
      <progress className="block h-2 w-full overflow-hidden rounded-full accent-[#244ff1]" aria-label="필수 증빙 완료" value={required.length - due.length} max={required.length} />
      <dl className="divide-y divide-[#e4e9f1]">
        {rows.map(row => (
          <div key={row.label} className="flex flex-wrap justify-between gap-x-2 py-1.5">
            <dt className="font-semibold">{row.label}</dt>
            <dd className={row.ok ? "text-[#334155]" : "font-bold text-[#983311]"}>{row.detail}</dd>
          </div>
        ))}
      </dl>
      <p className="rounded-xl bg-[#eef3ff] p-3 text-[#233e80]">
        {urgent ? "미해결 중대 신고부터 확인하세요." : staff === null || urgent === null ? "운영 집계를 확인할 수 없어 초대를 보류합니다. DB 반영 상태를 확인하세요."
          : staff < minimum ? (direct ? "복구할 수 있는 운영자 계정 한 개를 인증하세요." : "단계별 초대에는 담당자와 대체자가 각각 복구할 수 있는 계정이 필요해요.")
          : missing.length ? "안내 내용을 확정하고 비회원 화면에서 확인하세요."
          : due.length ? `다음 확인 항목 · ${due[0]} ${gates[due[0]]}`
          : "필수 증빙을 기록했어요. 경기와 남은 정원을 확인하고 운영자가 초대를 결정하세요."}
        <Link href="/privacy" className="block min-h-11 pt-3 font-bold text-[#1946cc] underline">공개 안내 확인하기</Link>
      </p>
      {due.length > 0 && <details>
        <ExpandRow>남은 필수 증빙 {due.length}개 보기</ExpandRow>
        <ul className="space-y-1 pb-2 text-[#34466c]">
          {due.map(key => <li key={key}><b>{key}</b> {gates[key]}</li>)}
        </ul>
      </details>}
    </section>
  );
}

// Failure of this secondary aggregate must never block safety, cancellation or refund work.
export async function ContactRetention() {
  let summary;
  try {
    const { data, error } = await (await createServerSupabaseClient()).rpc("beta_contact_retention")
      .abortSignal(AbortSignal.timeout(3500));
    if (!error && data) {
      const { minimum_days: days, past_matches: games, past_copies: copies, excluded_matches: excluded,
        eligible_matches: eligible, eligible_copies: eligibleCopies } = data;
      if ([days, games, copies, excluded, eligible, eligibleCopies].every(n => count(n) !== null) &&
        days >= 90 && games === excluded + eligible && copies >= eligibleCopies) {
        summary = { days, games, copies, excluded, eligible, eligibleCopies };
      }
    }
  } catch { /* Leave the field unknown when the aggregate is unavailable. */ }
  return (
    <details className="surface-card min-w-0 space-y-2 px-4 py-1.5 text-sm leading-6 open:pb-5 sm:px-6">
      <ExpandRow icon={ShieldCheck}>지난 경기 연락처 보관 현황</ExpandRow>
      {summary ? <>
        <p>연락처가 남은 경기 <strong>{summary.games}건</strong> · 신청 사본 {summary.copies}건</p>
        <p>정리 검토 가능 {summary.eligible}경기 · 사본 {summary.eligibleCopies}건</p>
        <p className="text-[#556277]">검토 제외 {summary.excluded}경기 · 종료 후 {summary.days}일 이내이거나 정산·신고 등 확인이 필요한 경기예요.</p>
        <p className="rounded-xl bg-[#f4f6fa] p-3">자동 삭제되지 않아요. 승인된 보관 기간과 예외를 확인한 뒤 DB 관리자가 별도로 처리하세요. 프로필 연락처와 백업은 집계에서 제외돼요.</p>
      </> : <p>집계 확인 불가 · DB 반영 상태를 확인하고 다시 조회하세요.</p>}
    </details>
  );
}

type Usage = { ready: boolean; day: number; month: number };

function remaining(value: Usage | undefined) {
  if (value?.ready === false) return "설정 대기 · 호출 중지";
  if (value?.ready !== true || count(value.day) === null || count(value.month) === null ||
      value.day > 100 || value.month > 1000) return "확인 불가";
  const today = 100 - value.day;
  const month = 1000 - value.month;
  return `오늘 ${Math.min(today, month)}회 · 이번 달 ${month}회`;
}

export async function VenueBudget() {
  let budget: Partial<Record<"search" | "address", Usage>> | undefined;
  try {
    const { data, error } = await (await createServerSupabaseClient()).rpc("beta_venue_budget")
      .abortSignal(AbortSignal.timeout(3500));
    if (!error) budget = data;
  } catch { /* An unavailable counter must not be treated as an unused quota. */ }
  return (
    <details className="surface-card min-w-0 space-y-2 px-4 py-1.5 text-sm leading-6 open:pb-5 sm:px-6">
      <ExpandRow icon={MapPinned}>구장 검색 한도</ExpandRow>
      <p>풋링크 서버에서 허용하는 잔여 횟수예요. 한국 시간 기준으로 집계하며 실패한 시도도 포함해요.</p>
      <dl className="divide-y divide-[#e4e9f1]">
        {([["search","구장 이름"],["address","주소 변환"]] as const).map(([key, label]) => (
          <div key={key} className="flex flex-wrap justify-between gap-x-2 py-1.5">
            <dt className="font-bold">{label}</dt><dd>{remaining(budget?.[key])}</dd>
          </div>
        ))}
      </dl>
      <p className="text-[#556277]">지도 표시와 다른 앱 사용량은 네이버 콘솔에서 별도로 확인하세요. 검색을 쓸 수 없으면 주소와 좌표를 직접 입력할 수 있어요.</p>
    </details>
  );
}
