import Link from "next/link";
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
  const panel = "surface-card space-y-3 rounded-[20px] p-4";
  const keys = <><input type="hidden" name="match" value={match ?? ""}/><input type="hidden" name="target" value={target ?? ""}/></>;
  return <div className="space-y-4 pb-6">
    <header className="flex items-center justify-between">
      <h1 className="text-2xl font-extrabold">신고·차단</h1>
      <Link className="py-3 text-sm font-semibold underline" href="/account">내 계정</Link>
    </header>
    {demo && <p className="text-sm">미리보기입니다. 실제 개인정보는 입력하지 마세요.</p>}
    {!demo && !user && <p className={panel}>이전에 사용한 계정으로 로그인해 주세요. <Link href="/account" className="font-bold underline">계정 확인하기</Link></p>}
    {match && target && (demo || user) && <>
      <section className={panel}>
        <h2 className="text-lg font-bold">운영자에게 신고</h2>
        <ActionForm label="신고 접수하기">
          {keys}<input type="hidden" name="action" value="report"/>
          <label className="block">사유<select className="block min-h-12 w-full rounded-xl border px-3" name="kind" required defaultValue="">
            <option value="" disabled>사유를 선택하세요</option>
            {Object.entries(reports).map(([key,name])=><option key={key} value={key}>{name}</option>)}
          </select></label>
          <label className="block">발생한 일<textarea className="block min-h-28 w-full rounded-xl border p-3" required minLength={2} maxLength={500}
            placeholder="이름, 연락처, 계좌번호 등은 제외해 주세요." name="note"/></label>
          <p>신고 내용은 담당 운영자가 확인합니다. 긴급한 위험이 있다면 현장 안전을 먼저 확보하세요.</p>
        </ActionForm>
      </section>
      <details className={panel}><summary className="cursor-pointer py-2 font-bold">상대방 차단</summary>
        <ActionForm label="차단하기" confirm="상대방의 새 신청과 연락처 접근을 차단합니다.">
          {keys}<input type="hidden" name="action" value="block"/>
          <p>이미 전달된 연락처는 회수할 수 없어요. 확정된 자리는 별도로 취소해야 합니다.</p>
        </ActionForm>
      </details>
    </>}
    {failed ? <p role="alert">처리 내역을 불러오지 못했어요. 잠시 후 새로고침해 주세요.</p> : <>
      <section className={panel}><h2 className="font-bold">신고·권리 요청 처리 내역</h2>
        {!inbox.cases.length && <p className="text-sm text-[#50635d]">접수한 요청이 없어요.</p>}
        {inbox.cases.map(c=><article key={c.id} className="border-t pt-3 text-sm">
          <strong>{kinds[c.kind]} · {states[c.status]}</strong><p>{shortDate(c.created)}</p>
          {c.reply && <p className="mt-2 wrap-anywhere rounded-xl bg-[#eff5f1] p-3">{c.reply}</p>}
        </article>)}
      </section>
      <section className={panel}><h2 className="font-bold">내가 차단한 사람</h2>
        {!inbox.blocks.length && <p className="text-sm text-[#50635d]">차단한 사람이 없어요.</p>}
        {inbox.blocks.map(person=><ActionForm key={person.id} label="차단 해제" confirm={person.nickname+"님을 다시 허용합니다."}>
          <input type="hidden" name="action" value="unblock"/><input type="hidden" name="target" value={person.id}/>
        </ActionForm>)}
      </section>
    </>}
    <Link className="block py-3 text-sm font-semibold underline" href="/privacy">개인정보 처리 안내</Link>
  </div>;
}
