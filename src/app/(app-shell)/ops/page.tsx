import Link from "next/link";
import { ClipboardCheck, Inbox, Ticket, UserRoundX } from "lucide-react";

import { ScreenHeader } from "@/components/app/screen-header";
import { ExpandRow } from "@/components/beta/expand-row";
import { Textarea } from "@/components/ui/textarea";
import { getEnrollmentAction } from "@/app/actions/account";
import { ActionForm } from "@/components/beta/action-form";
import { KpiReport } from "@/components/beta/kpi-report";
import { getAppDataSource } from "@/lib/app-config";
import { canOpen, decisions, gates, kinds, shortDate, states, type Dashboard } from "@/lib/beta-safety";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
const panel = "surface-card min-w-0 space-y-4 p-4 text-sm leading-6 sm:p-6";
const disclosure = "surface-card min-w-0 space-y-2 px-4 py-1.5 text-sm leading-6 open:pb-5 sm:px-6";
const field = "block min-h-12 w-full min-w-0 rounded-xl border border-[#d3dae6] bg-white px-3 text-base font-medium focus:border-[#244ff1]";
const example: Dashboard = {
  control:{ recruiting:false,seats:10 }, stats:{}, checks:{}, cancellations:[], cases:[],
};

export default async function OpsPage() {
  const demo = getAppDataSource() === "demo";
  let model = example;
  if (!demo) {
    const status = await getEnrollmentAction();
    if (!status.operator || status.suspended) {
      return <p className={panel}>운영자만 볼 수 있어요. <Link className="underline" href="/account">내 계정</Link></p>;
    }
    const { data, error } = await (await createServerSupabaseClient()).rpc("beta_dashboard")
      .abortSignal(AbortSignal.timeout(8000));
    if (error || !data) return <p role="alert" className={panel}>운영 정보를 불러오지 못했어요. 새로고침해 주세요.</p>;
    model = data as Dashboard;
  }
  const { cases, stats, control, checks, cancellations } = model;
  const pending = cases.filter(item=>item.status!=="resolved").length;
  return (
    <>
      <ScreenHeader href="/account" ariaLabel="계정 관리로 돌아가기" />
      <section className="relative isolate min-w-0 overflow-hidden rounded-[20px] bg-[#101828] p-5 text-white sm:p-6">
        <svg aria-hidden className="pointer-events-none absolute right-0 top-0 -z-10 h-full opacity-65" viewBox="0 0 220 160" fill="#244ff1">
          <path d="M212 0H220V160H142ZM183 0H201L131 160H113ZM162 0H173L103 160H92Z" />
        </svg>
        <div className="flex flex-wrap items-center justify-between gap-x-3">
          <p className="text-[15px] font-bold text-[#c4fa35]">
            {demo ? "미리보기 · 변경 불가" : control.recruiting ? "초대 진행 중" : "초대 중지"}
          </p>
          <Link href="/account" className="inline-flex min-h-11 items-center text-[14px] font-semibold underline underline-offset-4">내 계정</Link>
        </div>
        <dl className="mt-4 grid grid-cols-3 gap-3 border-t border-white/20 pt-4">
          <div className="min-w-0">
            <dt className="text-[14px] text-[#d7dfef]">미처리</dt>
            <dd className="mt-1 text-[24px] font-extrabold leading-tight tabular-nums sm:text-[32px]">{pending}<span className="ml-0.5 text-[15px]">건</span></dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[14px] text-[#d7dfef]">취소 요청</dt>
            <dd className="mt-1 text-[24px] font-extrabold leading-tight tabular-nums sm:text-[32px]">{cancellations.length}<span className="ml-0.5 text-[15px]">건</span></dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[14px] text-[#d7dfef]">초대 등록</dt>
            <dd className="mt-1 text-[24px] font-extrabold leading-tight tabular-nums sm:text-[32px]">{stats.invited ?? 0}<span className="text-[15px] font-semibold"> / {control.seats}명</span></dd>
          </div>
        </dl>
      </section>

      <div className="grid min-w-0 items-start gap-4 min-[960px]:grid-cols-2 min-[960px]:gap-6">
        <div className="min-w-0 space-y-4">
          <section className={panel}>
            <h2 className="flex items-center gap-2 text-[19px] font-extrabold tracking-tight">
              <Inbox size={21} aria-hidden className="shrink-0 text-[#244ff1]" />신고·권리 요청
            </h2>
            {!cases.length && <p className="rounded-xl bg-[#f4f6fa] px-3 py-6 text-center font-medium text-[#556277]">처리할 요청이 없어요.</p>}
            {cases.map(item => (
              <details className="border-t border-[#e4e9f1] pt-1" key={item.id}>
                <ExpandRow>
                  <span className="min-w-0 wrap-anywhere">
                    {states[item.status]} · {kinds[item.kind]}
                    <small className="mt-1 block text-[14px] font-medium text-[#556277]">{shortDate(item.created)} · {item.title ?? "계정 요청"}</small>
                  </span>
                </ExpandRow>
                <p className="wrap-anywhere rounded-xl bg-[#f4f6fa] p-3">{item.note}</p>
                <p className="my-3 wrap-anywhere text-[#556277]">접수번호 {item.id.slice(0, 8)} {item.nickname && "· 대상 " + item.nickname}</p>
                {item.reply && <p className="mb-3 wrap-anywhere rounded-xl bg-[#edf1ff] p-3">직전 답변 · {item.reply}</p>}
                <ActionForm operator disabled={demo} confirm="대상과 신고자에게 표시할 답변을 확인했습니다." label="처리 기록">
                  <input type="hidden" name="value" value={item.id} />
                  <label className="block space-y-2 font-bold">
                    조치
                    <select className={field} name="action">
                      <option value="review">{decisions.review}</option>
                      {item.match_id && (item.held ? <option value="release">{decisions.release}</option> : <option value="hold">{decisions.hold}</option>)}
                      {item.target_id && (item.suspended ? <option value="restore">{decisions.restore}</option> : <option value="suspend">{decisions.suspend}</option>)}
                      {item.kind === "appeal" && <option value="restore">{decisions.restore}</option>}
                      <option value="resolve">{decisions.resolve}</option>
                    </select>
                  </label>
                  <label className="block space-y-2 font-bold">
                    신고자에게 보일 답변
                    <Textarea name="note" required minLength={2} maxLength={500} />
                  </label>
                  <p className="text-[#556277]">처리 완료는 결과 기록입니다. 개인정보 열람·정정·삭제는 본인 확인과 실제 처리를 마친 뒤 완료하세요.</p>
                </ActionForm>
              </details>
            ))}
          </section>
          {cancellations.map(c => (
            <details key={c.id} className={disclosure}>
              <ExpandRow icon={UserRoundX}>참가 취소 · {c.title}</ExpandRow>
              <p className="wrap-anywhere text-[#556277]">{c.nickname} · {shortDate(c.start)} 경기 · {shortDate(c.created)} 요청</p>
              <ActionForm operator disabled={demo} label="운영자 취소 승인" confirm="모집자와 연락이 닿지 않아 대신 승인하고 자리를 복원합니다.">
                <input type="hidden" name="action" value="approve" />
                <input type="hidden" name="value" value={c.id} />
              </ActionForm>
            </details>
          ))}
        </div>
        <div className="min-w-0 space-y-4">
          <KpiReport stats={stats} />
          <details className={disclosure}>
            <ExpandRow icon={ClipboardCheck}>출시 확인표 · {Object.keys(checks).length} / {Object.keys(gates).length}</ExpandRow>
            <p className="pb-2 text-[#556277]">실제로 검증한 항목만 날짜와 근거를 남기세요. 확인을 취소하려면 근거를 비우고 저장하세요.</p>
            {Object.entries(gates).map(([key, name]) => (
              <details className="border-t border-[#e4e9f1] open:pb-4" key={key}>
                <ExpandRow>{checks[key] ? "확인" : "대기"} · {key} {name}</ExpandRow>
                <ActionForm operator disabled={demo} confirm="기록 변경을 확인합니다." label="확인표 저장">
                  <input name="action" type="hidden" value="check" />
                  <input name="value" type="hidden" value={key} />
                  <label className="block space-y-2 font-bold">
                    검증일과 근거
                    <Textarea name="note" maxLength={200} defaultValue={checks[key] ?? ""} />
                  </label>
                </ActionForm>
              </details>
            ))}
          </details>
          <details className={disclosure}>
            <ExpandRow icon={Ticket}>초대 관리</ExpandRow>
            <p className="pb-2 text-[#556277]">모집자 준비는 P01~15와 M01, 참가자 초대는 S01·S02·G01까지 확인합니다. 중대 신고를 먼저 처리하세요. 확대 검토 기록만으로 공개되지 않습니다.</p>
            <ActionForm operator disabled={demo || !canOpen(checks, 5)} label="초대 열기" confirm="운영 가능 인원과 필수 검증 근거를 확인했습니다.">
              <input type="hidden" name="action" value="start" />
              <label className="block space-y-2 font-bold">
                총 참여 한도
                <select className={field} name="value">
                  {[5, 10, 30].map(cap => <option key={cap} disabled={!canOpen(checks, cap)} value={cap}>{cap}명 {cap === 5 && "· 모집자 준비"}</option>)}
                </select>
              </label>
            </ActionForm>
            {control.recruiting && (
              <>
                <ActionForm operator label="초대 코드 1개 발급" confirm="초대 대상자를 확인했습니다.">
                  <input name="action" type="hidden" value="invite" />
                </ActionForm>
                <ActionForm operator label="신규 초대 중지" confirm="아직 사용하지 않은 코드를 모두 만료시킵니다.">
                  <input name="action" type="hidden" value="pause" />
                </ActionForm>
              </>
            )}
          </details>
        </div>
      </div>
    </>
  );
}
