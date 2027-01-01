import Link from "next/link";
import { Ban, Flag, Inbox as InboxIcon, Info, UserRoundMinus } from "lucide-react";

import { ScreenHeader } from "@/components/app/screen-header";
import { ExpandRow } from "@/components/beta/expand-row";
import { Textarea } from "@/components/ui/textarea";
import { ActionForm } from "@/components/beta/action-form";
import { getAppDataSource } from "@/lib/app-config";
import { kinds, reports, shortDate, states, type Inbox } from "@/lib/beta-safety";
import { getServerAuthUser, createServerSupabaseClient } from "@/lib/supabase/server";

export default async function SafetyPage({ searchParams }: { searchParams: Promise<{ match?:string; target?:string }> }) {
  const { match, target } = await searchParams;
  const demo = getAppDataSource() === "demo";
  const user = demo ? null : await getServerAuthUser();
  let inbox: Inbox = { cases:[],blocks:[] };
  let failed = false;
  if (user) {
    const { data, error } = await (await createServerSupabaseClient()).rpc("beta_inbox");
    if (error || !data) failed = true;
    else inbox = data as Inbox;
  }
  const panel = "surface-card min-w-0 space-y-4 p-4 sm:p-6";
  const heading = "flex items-center gap-2 text-[19px] font-extrabold tracking-tight";
  const muted = "text-sm leading-6 text-[#556277]";
  const keys = (
    <>
      <input type="hidden" name="match" value={match ?? ""} />
      <input type="hidden" name="target" value={target ?? ""} />
    </>
  );
  const hasTarget = match && target && (demo || user);
  return (
    <>
      <ScreenHeader href="/account" ariaLabel="계정 관리로 돌아가기" />
      {demo && <p className="flex items-center gap-2 rounded-xl bg-[#e9efff] p-3 text-sm font-medium leading-6 text-[#203d9a]">
        <Info aria-hidden size={18} className="shrink-0" />미리보기입니다. 실제 개인정보는 입력하지 마세요.
      </p>}
      {!demo && !user && (
        <p className={panel}>이전에 사용한 계정으로 로그인해 주세요. <Link href="/account" className="font-bold text-[#244ff1] underline underline-offset-2">계정 확인하기</Link></p>
      )}
      <div className="grid min-w-0 items-start gap-4 min-[960px]:grid-cols-2 min-[960px]:gap-6">
        {hasTarget && (
          <div className="min-w-0 space-y-4">
            <section className={panel}>
              <h2 className={heading}>
                <Flag aria-hidden size={20} className="shrink-0 text-[#244ff1]" />운영자에게 신고
              </h2>
              <ActionForm label="신고 접수하기">
                {keys}
                <input type="hidden" name="action" value="report" />
                <label className="block space-y-2 font-bold">
                  사유
                  <select className="block min-h-12 w-full min-w-0 rounded-xl border border-[#d3dae6] bg-white px-3 text-base font-medium focus:border-[#244ff1]" name="kind" required defaultValue="">
                    <option value="" disabled>사유를 선택하세요</option>
                    {Object.entries(reports).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
                  </select>
                </label>
                <label className="block space-y-2 font-bold">
                  발생한 일
                  <Textarea className="min-h-36" required minLength={2} maxLength={500} name="note"
                    placeholder="이름, 연락처, 계좌번호 등은 제외해 주세요." />
                </label>
                <p className={muted}>신고 내용은 담당 운영자가 확인합니다. 긴급한 위험이 있다면 현장 안전을 먼저 확보하세요.</p>
              </ActionForm>
            </section>
            <details className="surface-card min-w-0 px-4 py-1.5 open:pb-5 sm:px-6">
              <ExpandRow icon={Ban}>상대방 차단</ExpandRow>
              <ActionForm label="차단하기" confirm="상대방의 새 신청과 연락처 접근을 차단합니다.">
                {keys}
                <input type="hidden" name="action" value="block" />
                <p className={muted}>이미 전달된 연락처는 회수할 수 없어요. 확정된 자리는 별도로 취소해야 합니다.</p>
              </ActionForm>
            </details>
          </div>
        )}
        {failed ? (
          <p role="alert" className="rounded-xl bg-[#fff0e9] p-4 text-sm text-[#923415]">처리 내역을 불러오지 못했어요. 잠시 후 새로고침해 주세요.</p>
        ) : (
          <div className={hasTarget ? "min-w-0 space-y-4" : "contents"}>
            <section className={panel}>
              <h2 className={heading}>
                <InboxIcon aria-hidden size={21} className="shrink-0 text-[#244ff1]" />신고·권리 요청 처리 내역
              </h2>
              {!inbox.cases.length && <p className="rounded-xl bg-[#f4f6fa] px-3 py-6 text-center text-sm font-medium text-[#556277]">접수한 요청이 없어요.</p>}
              {inbox.cases.map(c => (
                <article key={c.id} className="space-y-2 border-t border-[#e4e9f1] pt-4 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong className="text-[16px]">{kinds[c.kind]}</strong>
                    <span className="rounded-lg bg-[#edf1ff] px-2 py-1 text-[13px] font-semibold text-[#244ff1]">{states[c.status]}</span>
                  </div>
                  <p className={muted}>{shortDate(c.created)}</p>
                  {c.reply && <p className="wrap-anywhere rounded-xl bg-[#f4f6fa] p-3 leading-6">{c.reply}</p>}
                </article>
              ))}
            </section>
            <section className={panel}>
              <h2 className={heading}>
                <UserRoundMinus aria-hidden size={21} className="shrink-0 text-[#244ff1]" />내가 차단한 사람
              </h2>
              {!inbox.blocks.length && <p className="rounded-xl bg-[#f4f6fa] px-3 py-6 text-center text-sm font-medium text-[#556277]">차단한 사람이 없어요.</p>}
              {inbox.blocks.map(person => (
                <ActionForm key={person.id} label="차단 해제" confirm={person.nickname + "님을 다시 허용합니다."}>
                  <input type="hidden" name="action" value="unblock" />
                  <input type="hidden" name="target" value={person.id} />
                </ActionForm>
              ))}
            </section>
          </div>
        )}
      </div>
      <div className="flex flex-wrap gap-x-5 text-sm font-semibold text-[#556277] underline underline-offset-4">
        <Link className="inline-block min-w-0 py-3" href="/account">내 계정</Link>
        <Link className="inline-block min-w-0 py-3" href="/privacy">개인정보 처리 안내</Link>
      </div>
    </>
  );
}
