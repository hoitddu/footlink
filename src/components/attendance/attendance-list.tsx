"use client";

import { useRef, useState } from "react";
import { recordAttendance } from "@/app/(app-shell)/attendance/actions";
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
  const [editing, setEditing] = useState(!row.outcome);
  const [outcome, setOutcome] = useState(row.outcome);
  const [refund, setRefund] = useState<boolean | null | undefined>(row.outcome ? row.refunded : undefined);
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
      if (!demo && !await recordAttendance(row.request_id, outcome, refunded)) {
        setError(true);
        return;
      }
      onSave({ ...row, outcome, refunded });
      setEditing(false);
    } catch {
      setError(true);
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  return (
    <fieldset className="space-y-2 border-t border-[#dce6df] pt-3" disabled={pending} aria-label={row.nickname}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold [overflow-wrap:anywhere]">{row.nickname}</h3>
        {!editing && row.outcome && (
          <div className="flex items-center gap-1 text-sm font-semibold">
            <span role="status">
              {outcomes[row.outcome]}{row.refunded !== null && (row.refunded ? " · 환불 완료" : " · 환불 전")}
            </span>
            <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>수정</Button>
          </div>
        )}
      </div>
      {editing && (
        <>
          {row.confirmed ? (
            <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="참가 결과">
              {(Object.keys(outcomes) as Outcome[]).map((value) => (
                <ChoiceButton selected={outcome === value} key={value} onClick={() => {
                  if (outcome !== value) setRefund(value === row.outcome ? row.refunded : undefined);
                  setOutcome(value);
                  setError(false);
                }}>{outcomes[value]}</ChoiceButton>
              ))}
            </div>
          ) : (
            <p className="text-sm text-[#50635d]">취소된 참가 건입니다. 환불 상태만 수정할 수 있어요.</p>
          )}
          {refundRequired && (
            <fieldset>
              <legend className="mb-2 pt-1 text-sm font-semibold text-[#50635d]">환불 상태</legend>
              <div className="grid grid-cols-3 gap-1.5">
                {refundOptions.map(([value, label]) => (
                  <ChoiceButton key={label} className="text-sm" selected={refund === value} onClick={() => setRefund(value)}>
                    {label}
                  </ChoiceButton>
                ))}
              </div>
            </fieldset>
          )}
          {error && <p role="alert" className="text-sm text-red-800">기록을 저장하지 못했어요. 다시 시도해 주세요.</p>}
          <div className="flex gap-2">
            {row.outcome && (
              <Button size="sm" variant="secondary" onClick={() => {
                setEditing(false);
                setOutcome(row.outcome);
                setRefund(row.refunded);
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
  return (
    <>
      <div className="rounded-2xl bg-[#092e27] p-4 text-white" aria-live="polite">
        <p className="text-lg font-bold">실참석률 <span className="text-[#c5fb5c]">
          {known ? Math.round(attended / known * 100) + "%" : "산출 불가"}</span>
        </p>
        <p className="mt-1 text-sm">출석 {attended}명 / 확인 {known}명 · 미확인 {pending}명 · 취소 {cancelled}명</p>
      </div>
      {[...matches.entries()].map(([id, players]) => (
        <article key={id} className="surface-card space-y-4 rounded-[20px] p-4">
          <header>
            <time dateTime={players[0].start_at} className="text-sm font-medium text-[#50635d]">
              {dateFormat.format(new Date(players[0].start_at))}
            </time>
            <h2 className="mt-1 text-lg font-bold [overflow-wrap:anywhere]">{players[0].title}</h2>
          </header>
          {players.map((row) => (
            <Player key={row.request_id} row={row} demo={demo}
              onSave={(record) => setRows((current) => current.map((item) => item.request_id === record.request_id ? record : item))} />
          ))}
          <MatchFeedback demo={demo} host />
        </article>
      ))}
    </>
  );
}
