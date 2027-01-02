import Link from "next/link";
import { Inbox as InboxIcon, Info, UserRoundMinus } from "lucide-react";

import { ScreenHeader } from "@/components/app/screen-header";
import { ActionForm } from "@/components/beta/action-form";
import { DemoSafetyForms, SafetyForms } from "@/components/beta/safety-forms";
import { SupportContact } from "@/components/beta/support-contact";
import { getAppDataSource } from "@/lib/app-config";
import { kinds, shortDate, states, type Inbox } from "@/lib/beta-safety";
import { assertDatabaseId } from "@/lib/listing-validation";
import { listProfilesByIdsWithSupabase } from "@/lib/repositories/profiles";
import { safeNickname, safetyTarget } from "@/lib/safety-target";
import { getServerAuthUser, createServerSupabaseClient } from "@/lib/supabase/server";

type Client = Awaited<ReturnType<typeof createServerSupabaseClient>>;

async function readTarget(client: Client, userId: string, matchId: string, targetId: string) {
  assertDatabaseId(matchId);
  assertDatabaseId(targetId);
  const [me, game] = await Promise.all([
    client.from("profiles").select("id").eq("auth_user_id", userId).maybeSingle(),
    client.from("matches").select("id, creator_profile_id, title, start_at").eq("id", matchId).maybeSingle(),
  ]);
  if (me.error || game.error) throw new Error("TARGET_UNAVAILABLE");
  if (!me.data || !game.data || me.data.id === targetId) return null;
  const viewer = me.data.id;
  let applied = false;
  if (game.data.creator_profile_id !== targetId) {
    if (viewer !== game.data.creator_profile_id) return null;
    const request = await client.from("match_requests").select("id")
      .eq("match_id", matchId).eq("host_profile_id", viewer)
      .eq("requester_profile_id", targetId).limit(1).maybeSingle();
    if (request.error) throw request.error;
    if (!request.data) return null;
    applied = true;
  }
  const people = await listProfilesByIdsWithSupabase(client, [targetId]);
  const person = people.find(row => row.id === targetId);
  return person ? safetyTarget(viewer, game.data, person, applied) : null;
}

type Query = Record<string, string | string[] | undefined>;

export default async function SafetyPage({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  const match = typeof query.match === "string" ? query.match : "";
  const target = typeof query.target === "string" ? query.target : "";
  const demo = getAppDataSource() === "demo";
  const user = demo ? null : await getServerAuthUser();
  const hasTarget = Boolean(match && target && (demo || user));
  const fromActivity = query.from === "activity";
  const fromGame = !fromActivity && match && /^[a-z0-9_-]+$/i.test(match);
  const href = fromActivity ? "/activity" : fromGame ? `/match/${match}` : "/account";
  const backLabel = fromActivity ? "내 활동으로 돌아가기" : fromGame ? "경기 상세로 돌아가기" : "계정 관리로 돌아가기";
  let inbox: Inbox = { cases:[],blocks:[] };
  let failed = false;
  let subject = null;
  if (user) {
    const client = await createServerSupabaseClient();
    const [history, resolved] = await Promise.all([
      client.rpc("beta_inbox"),
      hasTarget ? readTarget(client, user.id, match, target).catch(() => null) : null,
    ]);
    if (history.error || !history.data) failed = true;
    else inbox = history.data as Inbox;
    subject = resolved;
  }
  const panel = "surface-card min-w-0 space-y-4 p-4 sm:p-6";
  const heading = "flex items-center gap-2 text-[19px] font-extrabold tracking-tight";
  return (
    <>
      <ScreenHeader href={href} ariaLabel={backLabel} />
      {demo && <p className="flex items-center gap-2 rounded-xl bg-[#e9efff] p-3 text-sm font-medium leading-6 text-[#203d9a]">
        <Info aria-hidden size={18} className="shrink-0" />미리보기입니다. 실제 개인정보는 입력하지 마세요.
      </p>}
      {!demo && !user && (
        <p className={panel}>이전에 사용한 계정으로 로그인해 주세요. <Link href="/account" className="font-bold text-[#244ff1] underline underline-offset-2">계정 확인하기</Link></p>
      )}
      <section className="space-y-1 text-sm leading-6 text-[#47566e]">
        <h2 className="font-bold text-[#101828]">긴급한 상황이라면 먼저 안전한 곳으로 이동해 주세요.</h2>
        <p>중대한 신고를 하면 해당 경기에서 당사자 간 새 신청·수락을 막아요. 수락 또는 확정된 당사자 간 중대 신고는 해당 경기도 보류해요. 다른 경기에서도 차단하려면 신고 후 차단을 선택하세요.</p>
        {!hasTarget && (
          <p>경기 상세에서 모집자를, <Link href="/activity?tab=listings" className="font-bold text-accent underline">내 모집</Link>에서 신청자를 선택해 신고하거나 차단할 수 있어요.</p>
        )}
      </section>
      <div className="grid min-w-0 items-start gap-4 min-[960px]:grid-cols-2 min-[960px]:gap-6">
        {hasTarget && (demo
          ? <DemoSafetyForms matchId={match} targetId={target} />
          : !subject && inbox.blocks.some(person => person.id === target)
            ? <p role="status" className={panel}>이미 차단한 상대방이에요. 내가 차단한 사람에서 확인할 수 있어요.</p>
            : <SafetyForms subject={subject} />)}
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
                  <p className="text-sm leading-6 text-[#556277]">{shortDate(c.created)}</p>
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
                <ActionForm key={person.id} label="차단 해제" confirm={safeNickname(person.nickname) + "님을 다시 허용합니다."}>
                  <input type="hidden" name="action" value="unblock" />
                  <input type="hidden" name="target" value={person.id} />
                </ActionForm>
              ))}
            </section>
          </div>
        )}
      </div>
      <SupportContact />
      <div className="flex flex-wrap gap-x-5 text-sm font-semibold text-[#556277] underline underline-offset-4">
        <Link className="inline-block min-w-0 py-3" href="/account">내 계정</Link>
        <Link className="inline-block min-w-0 py-3" href="/privacy">개인정보 처리 안내</Link>
      </div>
    </>
  );
}
