import { ChartNoAxesCombined } from "lucide-react";

import { ExpandRow } from "@/components/beta/expand-row";
import { betaCount, betaMetrics, type BetaStats } from "@/lib/beta-kpi";

const number = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 1 });
const fmt = (value: number | null) => value === null ? "—" : number.format(value);
const color = (reached: boolean | null) => reached === false ? "text-[#923415]" : "text-[#101828]";

function Ratios({ rows }: { rows: ReturnType<typeof betaMetrics>["funnel"] }) {
  return (
    <dl className="my-3 divide-y divide-[#e4e9f1] rounded-xl border border-[#e4e9f1] px-3">
      {rows.map(({ label, goal, maximum, reached, numerator, denominator, percent }) => (
        <div key={label} className="flex flex-wrap items-center justify-between gap-1 py-2">
          <dt>
            <span className="block font-bold">{label}</span>
            <span className="text-[#556277]">목표 {goal}% {maximum ? "이하" : "이상"}</span>
          </dt>
          <dd className="ml-auto min-w-0 text-right tabular-nums">
            <strong className={color(reached)}>{reached === false && "미달 · "}{percent === null ? "산출 불가" : fmt(percent) + "%"}</strong>
            <span className="block text-[#556277]">{fmt(numerator)} / {fmt(denominator)}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function KpiReport({ stats }: { stats: BetaStats }) {
  const report = betaMetrics(stats);
  const count = (key: string) => fmt(betaCount(stats, key));
  const heading = "mb-1.5 mt-5 text-[17px] font-extrabold tracking-tight";
  const caption = "text-[#556277]";

  return (
    <details className="surface-card min-w-0 px-4 py-1.5 text-sm leading-6 text-[#101828] sm:px-6">
      <ExpandRow icon={ChartNoAxesCombined}>
        <span className="min-w-0 wrap-anywhere">
          운영 지표 · 최근 14일
          <span className={report.insufficient ? "text-[#923415]" : caption}>
            {report.inconsistent ? " · 출석 집계 확인 필요" : report.insufficient ? " · 표본 부족" : " · 최소 표본 확보"}
          </span>
          <span className="mt-1 block text-[14px] font-medium text-[#556277]">신청 {fmt(report.requests)}건 / 30건 · 출석 확인 {fmt(report.known)}명 / 20명</span>
        </span>
      </ExpandRow>
      <div className="border-t border-[#e4e9f1] pb-4">
        <p className="mt-3 rounded-xl bg-[#f4f6fa] p-3">
          미해결 안전 신고 {count("unresolved_safety")}건 · 환불 미확인 {count("unknown_refunds")}건 · 환불 대기 {count("pending_refunds")}건
          {report.insufficient && <span className="block text-[#923415]">집계를 확인하고 표본이 모일 때까지 확대 판단을 보류하세요.</span>}
        </p>
        <h3 className={heading}>모집과 실참석</h3>
        <p className={caption}>신청 후 2시간이 지난 건의 연락 공유·거절을 집계합니다. 출석은 경기 시작일 기준으로 집계하고 취소와 승인 대기 건은 제외합니다. 환불은 기간에 관계없이 확인합니다.</p>
        <Ratios rows={report.outcomes} />
        <p className={caption}>무단 불참 {count("no_show")}명 · 미확인 {fmt(report.unknownAttendance)}명 · 취소 {count("cancelled")}건</p>
        <h3 className={heading}>조회부터 신청까지</h3>
        <p className={caption}>신청률은 사람과 경기 조합별로, 첫 신청과 재방문은 관찰 기간이 지난 대상만 집계합니다.</p>
        <Ratios rows={report.funnel} />
        {report.durations.map(({ label, seconds, goal, reached }) => (
          <p key={label} className="flex flex-wrap justify-between gap-1 py-1">
            <span>{label} 중앙값 · {goal}초 이내</span>
            <strong className={color(reached)}>{reached === false && "초과 · "}{seconds === null ? "산출 불가" : fmt(seconds) + "초"}</strong>
          </p>
        ))}
        <h3 className={heading}>빈 목록과 오류</h3>
        <p>경기 없음 {count("no_supply")}건 · 조건 불일치 {count("filtered_empty")}건 · 조회 오류 {count("feed_error")}건</p>
        <h3 className={heading}>신청자와 모집자 의견</h3>
        <p>시간 {count("feedback_time")} · 거리 {count("feedback_distance")} · 참가비 {count("feedback_fee")} · 실력 차이 {count("feedback_level")} · 신뢰 {count("feedback_trust")}</p>
        <p>늦은 응답 {count("feedback_delay")} · 무단 불참 {count("feedback_absence")}</p>
        <h3 className={heading}>현재 초대 현황과 향후 7일 경기</h3>
        <p>초대 참여자 {count("invited")}명 · 모집 중인 경기 {count("active_games")}건 · 모집자 {count("active_hosts")}명 · 경기일 {count("days_covered")}일</p>
        <p className={caption}>목표는 경기 10건 이상, 모집자 5명 이상, 3일 이상 분산입니다.</p>
        <Ratios rows={[report.concentration]} />
        <h3 className={heading}>확대 검토 전 확인</h3>
        <p>시작 시각이 지난 경기 중 취소 제외 · 직전 7일 {count("week_recent")}건, 그 전 7일 {count("week_previous")}건</p>
        <p>두 기간의 경기 진행 여부와 모집자 5명 이상 중 3명 이상의 재등록을 운영 기록과 대조하세요.</p>
        <p className={caption}>— 표시는 집계값이 없는 항목입니다. 공개 범위 확대는 2주 연속 경기 10건 이상 확보와 안전 문제를 확인한 뒤 책임자가 결정합니다.</p>
      </div>
    </details>
  );
}
