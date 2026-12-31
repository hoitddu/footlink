import Link from "next/link";
import { getEnrollmentAction } from "@/app/actions/account";
import { ActionForm } from "@/components/beta/action-form";
import { KpiReport } from "@/components/beta/kpi-report";
import { getAppDataSource } from "@/lib/app-config";
import { canOpen, decisions, gates, kinds, shortDate, states, type Dashboard } from "@/lib/beta-safety";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
const panel = "surface-card space-y-3 rounded-[20px] p-4 text-sm leading-6";
const summary = "cursor-pointer py-2 text-base font-bold";
const field = "block min-h-12 w-full rounded-xl border bg-white p-3";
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
  return <div className="space-y-4 pb-6">
    <header className="flex items-center justify-between">
      <h1 className="text-2xl font-extrabold">베타 운영</h1><Link href="/account" className="py-3 text-sm underline">내 계정</Link>
    </header>
    <section className="rounded-[20px] bg-[#092e27] p-5 text-white">
      <p className="font-semibold text-[#c5fb5c]">{demo ? "미리보기 · 변경 불가" : control.recruiting ? "초대 진행 중" : "초대 중지"}</p>
      <p className="mt-2 text-xl font-bold">미처리 {pending}건 · 취소 요청 {cancellations.length}건</p>
      <p className="mt-2 text-sm">초대 등록 {stats.invited ?? 0} / {control.seats}명</p>
    </section>
    <section className={panel}>
      <h2 className="text-lg font-bold">신고·권리 요청</h2>
      {!cases.length && <p>처리할 요청이 없어요.</p>}
      {cases.map(item=><details className="border-t pt-1" key={item.id}>
        <summary className={summary}>{states[item.status]} · {kinds[item.kind]} <small className="block font-normal">{shortDate(item.created)} · {item.title ?? "계정 요청"}</small></summary>
        <p className="wrap-anywhere rounded-xl bg-[#eff5f1] p-3">{item.note}</p>
        <p className="my-2">접수번호 {item.id.slice(0,8)} {item.nickname && "· 대상 "+item.nickname}</p>
        {item.reply && <p className="mb-3 wrap-anywhere">직전 답변 · {item.reply}</p>}
        <ActionForm operator disabled={demo} confirm="대상과 신고자에게 표시할 답변을 확인했습니다." label="처리 기록">
          <input type="hidden" name="value" value={item.id}/>
          <label className="block">조치<select className={field} name="action">
            <option value="review">{decisions.review}</option>
            {item.match_id && (item.held ? <option value="release">{decisions.release}</option> : <option value="hold">{decisions.hold}</option>)}
            {item.target_id && (item.suspended ? <option value="restore">{decisions.restore}</option> : <option value="suspend">{decisions.suspend}</option>)}
            {item.kind==="appeal" && <option value="restore">{decisions.restore}</option>}
            <option value="resolve">{decisions.resolve}</option>
          </select></label>
          <label className="block">신고자에게 보일 답변<textarea name="note" className={field} required minLength={2} maxLength={500}/></label>
          <p>처리 완료는 결과 기록입니다. 개인정보 열람·정정·삭제는 본인 확인과 실제 처리를 마친 뒤 완료하세요.</p>
        </ActionForm>
      </details>)}
    </section>
    {cancellations.map(c=><details key={c.id} className={panel}>
      <summary className={summary}>참가 취소 · {c.title}</summary>
      <p>{c.nickname} · {shortDate(c.start)} 경기 · {shortDate(c.created)} 요청</p>
      <ActionForm operator disabled={demo} label="운영자 취소 승인" confirm="모집자와 연락이 닿지 않아 대신 승인하고 자리를 복원합니다.">
        <input type="hidden" name="action" value="approve"/><input type="hidden" name="value" value={c.id}/>
      </ActionForm>
    </details>)}
    <KpiReport stats={stats}/>
    <details className={panel}>
      <summary className={summary}>출시 확인표 · {Object.keys(checks).length} / {Object.keys(gates).length}</summary>
      <p>실제로 검증한 항목만 날짜와 근거를 남기세요. 확인을 취소하려면 근거를 비우고 저장하세요.</p>
      {Object.entries(gates).map(([key,name])=><details className="border-t" key={key}>
        <summary className="min-h-11 cursor-pointer py-3 font-semibold">{checks[key] ? "확인" : "대기"} · {key} {name}</summary>
        <ActionForm operator disabled={demo} confirm="기록 변경을 확인합니다." label="확인표 저장">
          <input name="action" type="hidden" value="check"/><input name="value" type="hidden" value={key}/>
          <label className="block">검증일과 근거<textarea className={field} name="note" maxLength={200} defaultValue={checks[key] ?? ""}/></label>
        </ActionForm>
      </details>)}
    </details>
    <details className={panel}>
      <summary className={summary}>초대 관리</summary>
      <p>모집자 준비는 P01~15와 M01, 참가자 초대는 S01·S02·G01까지 확인합니다. 중대 신고를 먼저 처리하세요. 확대 검토 기록만으로 공개되지 않습니다.</p>
      <ActionForm operator disabled={demo || !canOpen(checks,5)} label="초대 열기" confirm="운영 가능 인원과 필수 검증 근거를 확인했습니다.">
        <input type="hidden" name="action" value="start"/>
        <label className="block">총 참여 한도<select className={field} name="value">
          {[5,10,30].map(cap=><option key={cap} disabled={!canOpen(checks,cap)} value={cap}>{cap}명 {cap===5 && "· 모집자 준비"}</option>)}
        </select></label>
      </ActionForm>
      {control.recruiting && <>
        <ActionForm operator label="초대 코드 1개 발급" confirm="초대 대상자를 확인했습니다.">
          <input name="action" type="hidden" value="invite"/>
        </ActionForm>
        <ActionForm operator label="신규 초대 중지" confirm="아직 사용하지 않은 코드를 모두 만료시킵니다.">
          <input name="action" type="hidden" value="pause"/>
        </ActionForm>
      </>}
    </details>
  </div>;
}
