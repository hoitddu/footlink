import { Suspense } from "react";
import { ContactRetention, LaunchReadiness, VenueBudget } from "@/components/beta/launch-readiness";
import { VenueChecks } from "@/components/create/venue-checks";
import { AlertQueue } from "@/components/delivery/alerts";
import Link from "next/link";
import { refundLabels } from "@/lib/refund";
import { publicPolicy } from "@/lib/support-email";
import { ClipboardCheck, Inbox, Ticket, UserRoundX, Wallet } from "lucide-react";

import { ScreenHeader } from "@/components/app/screen-header";
import { ExpandRow } from "@/components/beta/expand-row";
import { Textarea } from "@/components/ui/textarea";
import { getEnrollmentAction } from "@/app/actions/account";
import { getGroupLinks } from "@/app/actions/group-admin";
import { ActionForm, OperatorQueue } from "@/components/beta/action-form";
import { KpiReport } from "@/components/beta/kpi-report";
import { GroupInvites } from "@/components/ops/group-invites";
import { LaunchChecks } from "@/components/ops/launch-checks";
import { isLaunchReady } from "@/lib/launch-checks";
import { loadLaunchReadiness } from "@/lib/launch-readiness-server";
import { DirectLaunch } from "@/components/ops/direct-launch";
import { LaunchMonitor } from "@/components/ops/launch-monitor";
import { getAppDataSource } from "@/lib/app-config";
import { DIRECT_CAPACITY, canOpen, staffingReady, decisions, gates, kinds, shortDate, states, type Dashboard } from "@/lib/beta-safety";
import { socialOrigin, socialProviders } from "@/lib/social-config";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
const panel = "surface-card min-w-0 space-y-4 p-4 text-sm leading-6 sm:p-6";
const disclosure = "surface-card min-w-0 space-y-2 px-4 py-1.5 text-sm leading-6 open:pb-5 sm:px-6";
const field = "block min-h-12 w-full min-w-0 rounded-xl border border-[#d3dae6] bg-white px-3 text-base font-medium focus:border-[#244ff1]";
const example: Dashboard = {
  control:{ recruiting:false,seats:10 }, stats:{}, checks:{}, cancellations:[], cases:[], refunds:[],
};

async function GroupPanel({ blocked, available, pilot, games }: {
  blocked: string; available: number; pilot: boolean; games: NonNullable<Dashboard["games"]>;
}) {
  const links = await getGroupLinks();
  return <GroupInvites links={links} blocked={blocked} available={available} pilot={pilot} games={games} />;
}

export default async function OpsPage() {
  const demo = getAppDataSource() === "demo";
  let model = example;
  let hosting = false;
  if (!demo) {
    const status = await getEnrollmentAction();
    if (!status.operator || status.suspended) {
      return <p className={panel}>운영자만 볼 수 있어요. <Link className="underline" href="/account">내 계정</Link></p>;
    }
    const { data, error } = await (await createServerSupabaseClient()).rpc("beta_dashboard")
      .abortSignal(AbortSignal.timeout(8000));
    if (error || !data) return <p role="alert" className={panel}>운영 정보를 불러오지 못했어요. 새로고침해 주세요.</p>;
    model = data as Dashboard;
    hosting = status.enrolled;
  }
  const { cases, stats, control, checks, cancellations } = model;
  const { refunds = [] } = model;
  const enrolled = Number(stats.invited ?? 0);
  const reserved = Number(stats.reserved ?? 0);
  const capacityUsed = enrolled + reserved;
  const unreserved = Math.max(0, DIRECT_CAPACITY - capacityUsed);
  const { games = [], roster = [], erased = [] } = model;
  const policyReady = Boolean(publicPolicy(process.env));
  const stage = control.stage ?? 0;
  const direct = control.direct_release === true;
  const showDirect = demo || direct || (!control.pilot && !control.recruiting);
  const staged = !demo && !direct && (!showDirect || (model.verified_operators ?? 0) >= 2);
  const readiness = showDirect && !demo ? await loadLaunchReadiness() : null;
  const launchReady = isLaunchReady(readiness);
  const socialReady = Boolean(socialOrigin() && socialProviders().length);
  const requiresGames = staged && (control.pilot ? enrolled > 0 && !games.length : control.seats > 5 && stats.supply_ready !== true);
  const ready = !demo && policyReady && staffingReady(model, direct);
  const eligible = ready && stage === control.seats && (direct
    ? control.seats === DIRECT_CAPACITY && !control.pilot && launchReady
    : canOpen(checks, control.seats));
  const canIssue = eligible && control.recruiting && !requiresGames && capacityUsed < control.seats &&
    !(control.pilot && enrolled === 0 && reserved > 0);
  function directBlockReason() {
    if (control.recruiting || reserved > 0) return "방식을 바꾸려면 먼저 모든 신규 초대를 중지하세요.";
    if (control.pilot) return "초대 관리에서 목록 기반 초대로 전환한 뒤 대관·알림 절차를 다시 확인하세요.";
    if (!policyReady) return "공개 안내를 모두 게시해 주세요.";
    if (!socialReady) return "간편 로그인을 설정하고 가입 화면을 확인해 주세요.";
    if (!staffingReady(model, true)) return "운영자 인증 상태와 신고 보호 조치를 확인해 주세요.";
    return enrolled < DIRECT_CAPACITY ? "" : "이미 회원 한도에 도달했어요.";
  }
  function groupBlockReason() {
    if (!policyReady) return "공개 안내를 모두 게시한 뒤 단톡방 링크를 만들 수 있어요.";
    if (!socialReady) return "간편 로그인 설정과 가입 화면을 먼저 확인해 주세요.";
    if (!control.recruiting) return showDirect ? "신규 가입 관리에서 가입을 먼저 열어 주세요." : "신규 초대가 닫혀 있어요. 출시 전 확인을 마친 뒤 초대를 열어 주세요.";
    if (!eligible) return "운영자와 출시 전 점검 결과를 확인해 주세요.";
    if (control.pilot && enrolled === 0) return "초대 관리에서 모집자에게 개인 코드를 먼저 보내세요. 대관을 확인한 뒤 선수들을 한꺼번에 초대할 수 있어요.";
    if (requiresGames) return "모집 가능한 경기가 부족해요. 초대 관리에서 조건을 확인해 주세요.";
    return canIssue ? "" : "남은 정원이 없어요. 사용하지 않는 링크가 있는지 확인해 주세요.";
  }
  function invitationLabel() {
    if (demo) return "미리보기 · 변경 불가";
    if (showDirect) {
      if (!control.recruiting) return "가입 닫힘";
      if (enrolled >= DIRECT_CAPACITY) return `가입 마감 · ${DIRECT_CAPACITY}명 도달`;
      if (!eligible || !socialReady) return "가입 보류 · 운영 조건 확인";
      return unreserved === 0 ? "일반 가입 마감 · 남은 자리 모두 예약됨" : "가입 열림";
    }
    if (!control.recruiting) return "초대 중지";
    if (requiresGames) return "초대 보류 · 경기 부족";
    if (!eligible) return "초대 보류 · 운영 조건 확인";
    if (capacityUsed >= control.seats) return reserved > 0 ? "남은 정원 예약 완료" : "초대 한도 도달";
    return canIssue ? "초대 진행 중" : "모집자 등록 대기";
  }
  function canStart(cap: number) {
    if (direct || !ready || cap < capacityUsed || !canOpen(checks, cap)) return false;
    if (cap === 5) return true;
    if (control.pilot ? !games.length : stats.supply_ready !== true) return false;
    if (cap === 10) return stage >= 10 || (stage === 5 && enrolled >= 5);
    return stage === 30 || (stage === 10 && enrolled >= 10);
  }
  const pending = cases.filter(item=>item.status!=="resolved").length;
  const pauseForm = (
    <ActionForm operator label={direct ? "가입 닫기" : "신규 초대 중지"} confirm="미사용 개인 코드와 단톡방·경기 가입 링크를 모두 만료시킵니다. 다시 열어도 복구되지 않아요.">
      <input name="action" type="hidden" value="pause" />
    </ActionForm>
  );
  return (
    <>
      <ScreenHeader href="/account" ariaLabel="계정 관리로 돌아가기" />
      <section className="relative isolate min-w-0 overflow-hidden rounded-[20px] bg-[#101828] p-5 text-white sm:p-6">
        <svg aria-hidden className="pointer-events-none absolute right-0 top-0 -z-10 h-full opacity-65" viewBox="0 0 220 160" fill="#244ff1">
          <path d="M212 0H220V160H142ZM183 0H201L131 160H113ZM162 0H173L103 160H92Z" />
        </svg>
        <div className="flex flex-wrap items-center justify-between gap-x-3">
          <p className="text-[15px] font-bold text-[#c4fa35]">
            {direct && "바로 출시 · "}{invitationLabel()}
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
            <dt className="text-[14px] text-[#d7dfef]">가입 회원</dt>
            <dd className="mt-1 text-[24px] font-extrabold leading-tight tabular-nums sm:text-[32px]">{enrolled}<span className="text-[15px] font-semibold">{showDirect && !demo ? ` / ${DIRECT_CAPACITY}` : control.recruiting && ` / ${control.seats}`}명</span></dd>
          </div>
        </dl>
        {!demo && <p className="mt-3 text-sm leading-6 text-[#d7dfef]">
          {control.recruiting && !direct && <>미사용 코드와 링크 예약 {reserved}명 · 미배정 {Math.max(0, control.seats - capacityUsed)}명</>}
          {!policyReady && (
            <span className="block text-[#ffdea0]">신규 가입 불가 · 아래 점검 결과에서 아직 게시하지 않은 안내 항목을 확인하세요.</span>
          )}
          {direct && model.verified_operators === 1 && <span className="block text-[#ffdea0]">혼자 운영할 때는 신고에 대응할 수 없는 시간에 가입을 닫아 주세요.</span>}
          {direct && !games.length && <span className="block text-[#ffdea0]">홍보 전에 실제 경기와 대관 내역을 확인하세요.</span>}
        </p>}
      </section>

      {!demo && ((model.independent_review_count ?? 0) > 0 || (model.held_games ?? 0) > 0) && (
        <aside className="space-y-2 rounded-2xl bg-amber-50 p-4 text-sm leading-6 text-amber-950">
          <h2 className="font-bold">제한 중인 경기 {model.held_games ?? 0}건</h2>
          {(model.independent_review_count ?? 0) > 0 && <p>본인과 관련된 신고·요청 {model.independent_review_count}건은 다른 운영자가 검토해야 합니다.
            혼자 운영할 때는 심사를 보류하세요. 내 경기는 내 모집에서 취소할 수 있어요.</p>}
          <p>신고 한 건으로 신규 가입이 중단되지는 않아요. 다른 경기에도 피해가 우려되면 신규 가입을 직접 중지하세요.</p>
        </aside>
      )}

      {showDirect && !demo && (
        <section className="min-w-0 space-y-4" aria-label="신규 가입 관리">
          <div className={panel}>
            <h2 className="text-[19px] font-extrabold">신규 가입 관리</h2>
            <p className="rounded-xl bg-[#edf1ff] p-3 font-bold text-[#17389f] tabular-nums">
              가입 {enrolled} / {DIRECT_CAPACITY}명 · 초대 예약 {reserved}명 · 미예약 {unreserved}명
            </p>
            <p>경기는 누구나 둘러볼 수 있어요. 가입을 열면 경기 신청이나 모집을 시작할 때 카카오로 초대 코드 없이 가입할 수 있어요. 모집자를 포함해 회원이 {DIRECT_CAPACITY}명이 되면 신규 가입이 자동으로 마감돼요.</p>
            {reserved > 0 && <p className="text-[#743607]">초대 코드와 링크로 예약한 자리는 일반 가입에 쓸 수 없어요. 사용하지 않은 예약은 만료되거나 중지되면 풀려요.</p>}
            {control.recruiting ? (
              <>
                <p>가입을 닫아도 기존 회원은 계속 이용할 수 있어요. 한 단톡방만 중지하려면 아래 링크별 가입 현황을 이용하세요.</p>
                {pauseForm}
              </>
            ) : !launchReady && <p className="text-[#556277]">아래 네 항목을 확인해 저장하고 자동 점검을 통과하면 가입을 열 수 있어요.</p>}
          </div>
          <LaunchChecks readiness={readiness} live={direct}>
            {!direct && launchReady && (directBlockReason()
              ? <p className="rounded-xl bg-[#fff3df] p-3 text-[#743607]">{directBlockReason()}</p>
              : <DirectLaunch />)}
          </LaunchChecks>
        </section>
      )}
      {!demo && !direct && control.recruiting && (
        <details className={disclosure}>
          <ExpandRow><span className="text-[#983311]">모든 신규 초대 중지</span></ExpandRow>
          <p>이미 가입한 회원은 계속 이용할 수 있어요. 한 단톡방만 중지하려면 아래 링크별 가입 현황을 이용하세요.</p>
          {pauseForm}
        </details>
      )}
      <section className={panel} aria-label="경기 운영">
        <h2 className="text-[19px] font-extrabold">경기 운영</h2>
        <div className="grid min-w-0 gap-2 sm:grid-cols-2">
          <Link href="/ops/practice" prefetch={false} className="rounded-xl bg-[#edf1ff] px-4 py-3 text-center text-base font-bold text-[#17389f]">가상 경기 연습하기</Link>
          {!demo && <Link href={hosting ? "/create" : "/ops/host"} prefetch={false} className="rounded-xl bg-[#244ff1] px-4 py-3 text-center text-base font-bold text-white">{hosting ? "실제 경기 등록하기" : "모집자 프로필 등록"}</Link>}
        </div>
        <p className="text-[#556277]">연습은 정원을 쓰지 않아요. {hosting ? <>실제 신청과 취소는 <Link className="font-bold text-[#1946cc] underline" href="/activity?tab=listings">내 모집</Link>에서 관리하세요.</> : "이 계정으로 경기를 등록하려면 먼저 모집자 프로필을 작성하세요."}</p>
      </section>
      {demo && <LaunchChecks readiness={null} live={false} demo />}
      {!demo && <Suspense fallback={<p role="status" className={panel}>가입 현황 확인 중…</p>}><LaunchMonitor /></Suspense>}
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
                    {item.suspended && " · 계정 제한 중"}{item.held && " · 경기 보류 중"}
                    <small className="mt-1 block text-[14px] font-medium text-[#556277]">{shortDate(item.created)} · {item.title ?? "계정 요청"}</small>
                  </span>
                </ExpandRow>
                <p className="wrap-anywhere rounded-xl bg-[#f4f6fa] p-3">{item.note}</p>
                <p className="my-3 wrap-anywhere text-[#556277]">접수번호 {item.id.slice(0, 8)} {item.nickname && "· 대상 " + item.nickname}</p>
                {item.held && <p className="mb-3 text-amber-900">중대 신고를 모두 처리하고 경기 제한을 별도로 해제하세요. 경기 초대 링크는 새로 만들어야 합니다.</p>}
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
                      <option value="resolve" disabled={item.kind === "deletion" && !erased.includes(item.id)}>{decisions.resolve}</option>
                    </select>
                  </label>
                  <label className="block space-y-2 font-bold">
                    신고자에게 보일 답변
                    <Textarea name="note" required minLength={2} maxLength={500} />
                  </label>
                  {item.kind === "deletion" && <p className="rounded-xl bg-[#fff3df] p-3 text-[#743607]">
                    {erased.includes(item.id) ? "삭제 검증 기록이 있어요. 결과 통지 후 완료하세요." : "검토 시작 후 계정·과거 연락처·지표와 백업 복구 제외를 확인해 주세요. 별도 삭제 검증 기록이 있어야 완료할 수 있어요."}
                  </p>}
                  <p className="text-[#556277]">처리 완료는 결과 기록입니다. 개인정보 열람·정정·삭제는 본인 확인과 실제 처리를 마친 뒤 완료하세요.</p>
                </ActionForm>
              </details>
            ))}
          </section>
          {!demo && <Suspense fallback={<p role="status" className={panel}>단톡방 초대 링크 확인 중…</p>}>
            <GroupPanel key={String(control.recruiting)} blocked={groupBlockReason()} games={games}
              available={canIssue ? control.seats - capacityUsed : 0} pilot={Boolean(control.pilot)} />
          </Suspense>}
          <OperatorQueue>
            {refunds.length > 0 && (
              <section className={panel}>
                <h2 className="flex items-center gap-2 text-[19px] font-extrabold">
                  <Wallet aria-hidden size={21} className="text-[#244ff1]" />정산 확인 · {refunds.length}건
                </h2>
                <p className="text-[#556277]">입금과 반환 내역을 당사자와 대조하세요. 상태를 바꿔도 돈이 이체되지는 않아요.</p>
                {refunds.map((row) => (
                  <details key={row.id} className="border-t border-[#e4e9f1] pt-1">
                    <ExpandRow>
                      <span className="min-w-0 wrap-anywhere">
                        {refundLabels[row.refund_status]} · {row.nickname}
                        <small className="block text-sm text-[#556277]">
                          {row.title} · {shortDate(row.start)} · {row.prepaid ? "사전 정산" : "현장 정산"}
                        </small>
                      </span>
                    </ExpandRow>
                    <ActionForm operator disabled={demo} label="환불 상태 저장" confirm="받은 금액과 환불 여부를 확인했습니다.">
                      <input type="hidden" name="action" value="refund" />
                      <input type="hidden" name="version" value={row.version} />
                      <input type="hidden" name="value" value={row.id} />
                      <label className="block space-y-2 font-bold">
                        환불 상태
                        <select className={field} name="resolution" required defaultValue="">
                          <option value="" disabled>선택하세요</option>
                          <option value="pending">환불 전</option>
                          <option value="refunded">환불 완료</option>
                          <option value="not_required">해당 없음</option>
                        </select>
                      </label>
                    </ActionForm>
                  </details>
                ))}
              </section>
            )}
            {cancellations.map(c => (
              <details key={c.id} className={disclosure}>
                <ExpandRow icon={UserRoundX}>{c.escalate ? "즉시 인계 · " : ""}참가 취소 · {c.title}</ExpandRow>
                <p className="wrap-anywhere text-[#556277]">{c.nickname} · {shortDate(c.start)} 경기 · {shortDate(c.created)} 요청</p>
                <ActionForm operator disabled={demo} label="운영자 취소 승인" confirm="모집자와 연락이 닿지 않아 대신 승인합니다. 이미 시작했거나 마감한 모집은 다시 열리지 않아요.">
                  <input type="hidden" name="action" value="approve" />
                  <input type="hidden" name="value" value={c.id} />
                </ActionForm>
              </details>
            ))}
          </OperatorQueue>
        </div>
        <div className="min-w-0 space-y-4">
          {!demo && <AlertQueue scope="operator" />}
          {staged && <LaunchReadiness model={model} />}
          <KpiReport stats={stats} />
          {!demo && <Suspense fallback={<p role="status" className={panel}>연락처 보관 현황 확인 중…</p>}><ContactRetention /></Suspense>}
          {!demo && <Suspense fallback={<p role="status" className={panel}>검색 한도 확인 중…</p>}><VenueBudget /></Suspense>}
          <VenueChecks />
          {staged && <details className={disclosure}>
            <ExpandRow icon={ClipboardCheck}>단계별 초대 기록</ExpandRow>
            <p className="pb-2 text-[#556277]">실제로 검증한 항목만 날짜와 근거를 남기세요. 필수 근거를 지우고 저장하면 신규 초대가 중지되며 미사용 링크와 코드가 모두 만료돼요.</p>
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
          </details>}
          <details className={disclosure}>
            <ExpandRow icon={Ticket}>초대 관리</ExpandRow>
            <p className="rounded-xl bg-[#edf1ff] p-3 font-semibold text-[#17389f]">
              {showDirect ? `바로 출시 · ${DIRECT_CAPACITY}명 한도` : (control.pilot ? "경기별 소수 초대" : "목록 기반 초대") + " · " + (stage ? `${stage}인 단계` : "승인 전")}
              {direct ? control.direct_at && " · " + shortDate(control.direct_at) : control.stage_at && " · " + shortDate(control.stage_at)}
            </p>
            <p className="pb-2 text-[#556277]">{showDirect ?
              "일반 경기 주소를 공유하면 참여 요청을 누른 뒤 카카오로 시작할 수 있어요. 따로 자리를 예약할 때만 단톡방 링크나 개인 코드를 발급하세요. 가입을 닫으면 미사용 링크와 코드가 만료돼요." :
              "단계별 초대는 인증된 운영자 2명이 필요해요. 첫 5명은 P01~15·M01, 10명은 S01·S02·G01, 30명은 10명 시험과 G02 기록까지 필요해요. 별도 시험 모집 없이 시작하려면 바로 출시를 선택하세요."}</p>
            <p className="pb-2 text-[#556277]">
              운영자는 초대 없이 같은 계정으로 모집자 프로필을 등록할 수 있어요. 등록하면 회원 정원에 포함돼요.
              {control.pilot && <> <strong>첫 코드는 운영을 맡지 않은 모집자 한 명에게 보내세요.</strong> 모집자가 경기를 등록하면 대관 내역과 빈자리를 확인한 뒤 단톡방 링크 또는 개인 코드를 보내세요. 참가 확정은 모집자가 진행해요.</>}
            </p>
            {staged && !control.recruiting && <details className="border-t border-[#e4e9f1] pb-3">
              <ExpandRow>초대 방식 변경</ExpandRow>
              <ActionForm operator disabled={demo} label="초대 방식 저장" confirm="책임자 승인을 확인했습니다. S01·S02·G01·G02는 다시 확인합니다.">
                <input type="hidden" name="action" value="mode" />
                <input type="hidden" name="value" value={control.pilot ? "listed" : "pilot"} />
                <label className="block space-y-2 font-bold">
                  {control.pilot ? "목록 기반 초대" : "경기별 소수 초대"}로 전환하는 근거
                  <Textarea name="note" required minLength={2} maxLength={200} placeholder="연락처 없이 승인일과 근거만 남겨 주세요." />
                </label>
              </ActionForm>
            </details>}
            {requiresGames && !demo && (
              <p className="rounded-xl bg-[#fff3df] p-3 text-[#743607]">
                {control.pilot ? "해당 경기의 대관 내역을 대조하고 모집 상태와 남은 자리를 확인하세요." :
                  "단계별 초대에는 향후 7일간 모집자 5명 이상, 경기 10건 이상, 3일 이상 분산, 한 모집자 비중 40% 이하가 필요해요."}
                조건을 충족할 때까지 참가자 코드 발급과 등록이 보류돼요.
              </p>
            )}
            {staged && <ActionForm operator disabled={![5, 10, 30].some(canStart)} label="초대 열기" confirm="운영 가능 인원과 필수 검증 근거를 확인했습니다.">
              <input type="hidden" name="action" value="start" />
              <label className="block space-y-2 font-bold">
                총 참여 한도
                <select className={field} name="value" required defaultValue="">
                  <option value="" disabled>등록 회원과 코드·링크 예약 포함</option>
                  {[5, 10, 30].map(cap => <option key={cap} disabled={!canStart(cap)} value={cap}>{cap}명 {cap === 5 && (control.pilot ? "· 모집자와 참가자" : "· 모집자 준비")}</option>)}
                </select>
              </label>
            </ActionForm>}
            {control.recruiting && (
              <>
                <ActionForm operator hostInvite={control.pilot && enrolled === 0} disabled={!canIssue} label="초대 코드 1개 발급" confirm="초대 대상자를 확인했습니다.">
                  <input name="action" type="hidden" value="invite" />
                  {control.pilot && enrolled > 0 && (
                    <label className="block space-y-2 font-bold">
                      초대할 경기
                      <select className={field} name="value" required defaultValue="">
                        <option value="" disabled>대관을 확인한 경기 선택</option>
                        {games.map(game => (
                          <option key={game.id} value={game.id}>{shortDate(game.start_at)} · {game.title} · {game.remaining_slots}자리</option>
                        ))}
                      </select>
                    </label>
                  )}
                </ActionForm>
              </>
            )}
            {roster.length > 0 && <details className="border-t border-[#e4e9f1] pb-3">
              <ExpandRow>이탈 회원 정원 회수</ExpandRow>
              <ActionForm operator disabled={demo} label="계정 이용 중지 및 1명 회수" confirm="해당 회원의 이탈과 경기·출석·정산 인계를 확인했습니다. 이 조치는 앱에서 되돌릴 수 없어요.">
                <input name="action" type="hidden" value="retire" />
                <label className="block space-y-2 font-bold">
                  승인된 이탈 회원
                  <select className={field} name="value" required defaultValue="">
                    <option value="" disabled>회수 대상 선택</option>
                    {roster.map(member => (
                      <option key={member.id} value={member.id}>{member.nickname ?? "프로필 미등록"} · {shortDate(member.since)} · {member.id.slice(0, 8)}</option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-2 font-bold">
                  이탈 및 인계 확인 근거
                  <Textarea name="note" required minLength={2} maxLength={200} placeholder="확인 날짜와 증빙 번호만 입력해 주세요." />
                </label>
                <p>회수하면 새 초대 한 자리가 생겨요. 기존 이력은 보관 기준에 따라 유지됩니다. 탈퇴와 삭제는 별도로 처리하세요.</p>
              </ActionForm>
            </details>}
          </details>
        </div>
      </div>
    </>
  );
}
