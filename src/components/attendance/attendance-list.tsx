"use client";

import { CalendarDays, CheckCircle2, Pencil } from "lucide-react";
import { useRef, useState } from "react";
import { refundLabels, refundResolution } from "@/lib/refund";
import { PendingCancellation } from "./pending-cancellation";
import { recordAttendance, recordRefund } from "@/app/(app-shell)/attendance/actions";
import { MatchFeedback } from "@/components/feed/match-feedback";
import { Button, ChoiceButton } from "@/components/ui/button";
import { attendanceSummary, outcomes, type Attendance, type Outcome } from "./records";

const dateFormat = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", year: "numeric", month: "long", day: "numeric",
  hour: "2-digit", minute: "2-digit", hour12: false,
});
const refundOptions = [[null, "해당 없음"], [false, "환불 전"], [true, "환불 완료"]] as const;

function Player({ row, demo, onSave }: {
  row: Attendance;
  demo: boolean;
  onSave: (record: Attendance) => void;
}) {
  const initialRefund = row.refund_status === "unknown" ? undefined : row.refunded;
  const [editing, setEditing] = useState(!row.outcome);
  const [outcome, setOutcome] = useState(row.outcome);
  const [refund, setRefund] = useState<boolean | null | undefined>(row.outcome ? initialRefund : undefined);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const saving = useRef(false);
  const refundRequired = outcome === "cancelled" || outcome === "no_show";

  async function save() {
    if (saving.current || !outcome || (refundRequired && refund === undefined)) return;
    const refunded = refundRequired ? refund ?? null : null;
    saving.current = true;
    setPending(true);
    setError(false);
    try {
      const saved = demo || await (refundRequired && outcome === row.outcome
        ? recordRefund(row.request_id, refundResolution(refunded), row.version)
        : recordAttendance(row.request_id, outcome, refunded, row.version));
      if (!saved) {
        setError(true);
        return;
      }
      onSave({ ...row, outcome, refunded, version: row.version + 1, refund_status: refundRequired ? refundResolution(refunded) : null });
      setEditing(false);
    } catch {
      setError(true);
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  return (
    <fieldset className="min-w-0 space-y-3 border-t border-[#e3e9f2] pt-4" disabled={pending} aria-label={row.nickname}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex min-w-0 items-center gap-2 text-[16px] font-extrabold tracking-tight text-[#101828]">
          <span aria-hidden="true" className="grid size-[32px] shrink-0 place-items-center rounded-full bg-[#eaf0ff] text-[14px] font-bold text-[#2145c7]">
            {Array.from(row.nickname)[0]}
          </span>
          <span className="wrap-anywhere">{row.nickname}</span>
        </h3>
        {!editing && row.outcome && (
          <div className="flex flex-wrap items-center gap-1 text-[13px] font-semibold">
            <span role="status" className="inline-flex items-center gap-1 rounded-lg bg-[#eff3fa] px-2.5 py-1.5 text-[#25334a]">
              <CheckCircle2 aria-hidden="true" className="size-[14px] shrink-0 text-[#244ff1]" />
              {outcomes[row.outcome]}{row.refund_status ? " · " + refundLabels[row.refund_status] : ""}
            </span>
            <Button size="sm" variant="ghost" className="gap-1 px-2 text-[13px]" onClick={() => setEditing(true)}>
              <Pencil aria-hidden="true" size={14} />수정
            </Button>
          </div>
        )}
      </div>
      {row.disputed && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
        정정 요청이 접수됐어요. 운영자 확인 전까지 집계에서 제외돼요. 실제 참석 여부를 확인해 주세요.
      </p>}
      {row.refund_status === "unknown" && (
        <p className="rounded-xl bg-[#fff3df] p-3 text-sm leading-6 text-[#743607]">
          {row.prepaid && "사전 정산 경기예요. "}받은 금액과 환불 여부를 확인하고 수정에서 기록해 주세요.
        </p>
      )}
      {editing && (
        <>
          {row.confirmed && row.can_edit_attendance !== false ? (
            <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="참가 결과">
              {(Object.keys(outcomes) as Outcome[]).map((value) => (
                <ChoiceButton className="px-1 text-[14px]" selected={outcome === value} key={value} onClick={() => {
                  if (outcome !== value) setRefund(value === row.outcome ? initialRefund : undefined);
                  setOutcome(value);
                  setError(false);
                }}>{outcomes[value]}</ChoiceButton>
              ))}
            </div>
          ) : (
            <p className="text-sm text-[#556277]">출석 변경이 종료되어 환불 상태만 수정할 수 있어요.</p>
          )}
          {refundRequired && (
            <fieldset>
              <legend className="mb-2 pt-1 text-sm font-semibold text-[#556277]">환불 상태</legend>
              <div className="grid grid-cols-3 gap-1.5">
                {refundOptions.map(([value, label]) => (
                  <ChoiceButton key={label} className="px-1 text-[13px]" selected={refund === value} onClick={() => setRefund(value)}>
                    {label}
                  </ChoiceButton>
                ))}
              </div>
            </fieldset>
          )}
          {error && <p role="alert" className="text-sm text-red-800">기록이 변경됐거나 저장 결과를 확인할 수 없어요. 이체 내역과 최신 기록을 먼저 확인하세요. <a className="underline" href="/attendance">최신 상태 확인</a></p>}
          <div className="flex gap-2">
            {row.outcome && (
              <Button size="sm" variant="secondary" onClick={() => {
                setEditing(false);
                setOutcome(row.outcome);
                setRefund(initialRefund);
                setError(false);
              }}>돌아가기</Button>
            )}
            <Button size="sm" className="grow" disabled={pending || !outcome || (refundRequired && refund === undefined)} onClick={save}>
              {pending ? "저장 중" : "기록 저장"}
            </Button>
          </div>
        </>
      )}
    </fieldset>
  );
}

export function AttendanceList({ initialRows, demo }: { initialRows: Attendance[]; demo: boolean }) {
  const [rows, setRows] = useState(initialRows);
  const matches = new Map<string, Attendance[]>();
  for (const row of rows) {
    const group = matches.get(row.match_id);
    if (group) group.push(row);
    else matches.set(row.match_id, [row]);
  }
  const { known, attended, pending, cancelled } = attendanceSummary(rows);
  const cancellations = rows.filter((row) => row.cancellation_requested_at).length;
  const rate = known ? Math.round(attended / known * 100) : null;
  return (
    <div className="grid min-w-0 items-start gap-4 min-[960px]:grid-cols-[330px_1fr] min-[960px]:gap-6">
      <div className="rounded-[18px] bg-[#101828] p-5 text-white min-[960px]:sticky min-[960px]:top-[var(--app-sticky-top)]"
        aria-live="polite" aria-atomic="true">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[14px] font-semibold text-[#cdd6e7]">실참석률</h2>
            <p className="mt-1 text-[30px] leading-tight font-black tracking-[-0.045em] tabular-nums text-[#c4fa35]">
              {rate === null ? "산출 불가" : rate + "%"}
            </p>
            <p className="mt-1 text-[13px] tabular-nums text-[#e0e7f4]">출석 {attended}명 / 확인 {known}명</p>
          </div>
          <svg aria-hidden="true" viewBox="0 0 80 80" width="78" height="78" fill="none" strokeWidth="7">
            <circle cx="40" cy="40" r="35" stroke="#35435d" />
            {rate !== null && rate > 0 && (
              <circle cx="40" cy="40" r="35" stroke="#c4fa35" strokeLinecap="round" pathLength="100"
                strokeDasharray={`${rate} 100`} transform="rotate(-90 40 40)" />
            )}
            <path stroke="#abbad2" strokeWidth="1.7" d="M22 28h36v24H22zM40 28v24M22 34h6v12h-6m36-12h-6v12h6" />
            <circle cx="40" cy="40" r="5" stroke="#abbad2" strokeWidth="1.7" />
          </svg>
        </div>
        {cancellations > 0 && <p className="mt-3 text-sm text-[#ffdfa8]">취소 요청 {cancellations}건 · 승인 대기 중</p>}
        <dl className="mt-5 grid grid-cols-3 divide-x divide-[#35435d] border-t border-[#35435d] pt-4 text-center">
          {[
            { label: "무단 불참", count: known - attended },
            { label: "미확인", count: pending },
            { label: "취소", count: cancelled },
          ].map(({ label, count }) => (
            <div key={label}>
              <dt className="text-[12px] text-[#cdd6e7]">{label}</dt>
              <dd className="mt-1 text-[19px] font-extrabold tabular-nums">{count}<span className="ml-0.5 text-[12px] font-medium">명</span></dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="min-w-0 space-y-4">
        {[...matches.entries()].map(([id, players]) => (
          <article key={id} className="surface-card min-w-0 space-y-4 rounded-[18px] p-4 sm:p-5">
            <header>
              <time dateTime={players[0].start_at}
                className="flex items-center gap-1.5 text-[13px] font-semibold tabular-nums text-[#2145c7]">
                <CalendarDays aria-hidden="true" className="size-[15px] shrink-0" />
                {dateFormat.format(new Date(players[0].start_at))}
              </time>
              <h2 className="mt-1.5 text-[21px] font-extrabold tracking-tight text-[#101828] wrap-anywhere">{players[0].title}</h2>
            </header>
            {players.map((row) => row.cancellation_requested_at ? (
              <PendingCancellation key={row.request_id} row={{ ...row, cancellation_requested_at: row.cancellation_requested_at }} />
            ) : (
              <Player key={row.request_id} row={row} demo={demo}
                onSave={(record) => setRows((current) => current.map((item) => item.request_id === record.request_id ? record : item))} />
            ))}
            <MatchFeedback demo={demo} host />
          </article>
        ))}
      </div>
    </div>
  );
}
