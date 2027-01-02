"use client";

import { useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Copy, Link2 } from "lucide-react";
import { updateGroupLink, type GroupLink, type NewInvitation } from "@/app/actions/group-admin";
import { ExpandRow } from "@/components/beta/expand-row";
import { Button } from "@/components/ui/button";
import { DIRECT_CAPACITY, shortDate, type Dashboard } from "@/lib/beta-safety";

const field = "block w-full min-w-0 max-w-full rounded-xl border border-[#d3dae6] bg-white px-2 py-3 text-base font-medium";
const warning = "rounded-xl bg-[#fff3df] p-3 text-[#743607]";
const confirmation = "flex min-h-12 cursor-pointer items-center gap-3 rounded-xl bg-[#f4f6fa] px-3 py-2.5 font-medium";
const check = "size-5 shrink-0 accent-[#244ff1]";

function CopyInvitation({ invitation, dismiss }: { invitation: NewInvitation; dismiss: () => void }) {
  const [status, setStatus] = useState("");
  const { link, url } = invitation;
  const message = [
    "⚽ 경기 남부에서 같이 공 차실 분, 풋링크에 초대합니다!",
    "만 19세 이상이라면 아래 링크를 열고 간편 로그인으로 가입해 주세요.",
    "최대 " + link.capacity + "명 · " + shortDate(link.expiresAt) + "까지",
    link.matchId ? "가입 후 경기 화면에서 따로 참가 신청해 주세요. 자리는 모집자가 확정합니다." :
      "가입 후 원하는 경기에 신청하거나 직접 선수를 모집할 수 있어요.",
    "이 방에서만 사용해 주세요.",
    url,
  ].join("\n");
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setStatus(text === url ? "링크를 복사했어요. 단톡방에 붙여 넣으세요." : "초대 문구와 링크를 복사했어요. 단톡방에 붙여 넣으세요.");
    } catch {
      setStatus("자동 복사가 안 돼요. 위 문구를 길게 눌러 직접 복사하세요.");
    }
  }
  return (
    <div className="space-y-3 rounded-2xl border border-[#c9d4f6] bg-[#f4f7ff] p-3">
      <h3 className="font-extrabold text-[#142959]">단톡방에 보낼 초대장 · {link.id.slice(0, 8)}</h3>
      <p>링크를 전달받은 사람도 가입할 수 있어요. 대상 단톡방을 확인하세요. 닫거나 새로고침하면 링크를 다시 볼 수 없어요.</p>
      <textarea aria-label="단톡방에 보낼 초대 문구" className="block w-full resize-y rounded-xl border border-[#cdd8f4] bg-white p-3 text-base text-[#152445]"
        rows={8} readOnly spellCheck={false} autoComplete="off" value={message} onFocus={e => e.currentTarget.select()} />
      <Button type="button" className="w-full gap-2" onClick={() => copy(message)}><Copy size={17} aria-hidden />카톡 초대 문구 복사</Button>
      <Button type="button" className="w-full" variant="secondary" onClick={() => copy(url)}>링크만 복사</Button>
      <p role="status" className="font-semibold text-[#17389f] empty:hidden">{status}</p>
      <Button type="button" className="w-full" variant="ghost" onClick={dismiss}>초대장 닫기</Button>
    </div>
  );
}

type Props = {
  links: GroupLink[] | null; blocked: string; available: number; pilot: boolean;
  games: NonNullable<Dashboard["games"]>;
};

export function GroupInvites({ links, blocked, available, pilot, games }: Props) {
  const router = useRouter();
  const sending = useRef(false);
  const feedback = useRef<HTMLParagraphElement>(null);
  const [working, setWorking] = useState(false);
  const [refreshing, refresh] = useTransition();
  const [notice, setNotice] = useState<{ ok: boolean; message: string } | null>(null);
  const [invitation, setInvitation] = useState<NewInvitation | null>(null);
  const pending = working || refreshing;
  const current = invitation && links?.find(item => item.id === invitation.link.id);
  const canCopy = current && !current.revoked && current.remaining > 0;

  useEffect(() => {
    if (notice) feedback.current?.scrollIntoView({ block: "nearest" });
  }, [notice]);

  // The raw link exists only until the operator closes the card, leaves or the link expires.
  useEffect(() => {
    if (!invitation) return;
    const clear = () => setInvitation(null);
    const timeout = window.setTimeout(clear, Math.max(0, Date.parse(invitation.link.expiresAt) - Date.now()));
    window.addEventListener("pagehide", clear);
    return () => {
      window.clearTimeout(timeout);
      window.removeEventListener("pagehide", clear);
    };
  }, [invitation]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || refreshing) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    sending.current = true;
    setWorking(true);
    setNotice(null);
    try {
      const result = await updateGroupLink(data);
      if (result.ok) {
        form.reset();
        if (result.invitation) setInvitation(result.invitation);
        else if (data.get("id") === invitation?.link.id) setInvitation(null);
      }
      setNotice({ ok: result.ok, message: result.message });
    } catch {
      setNotice({ ok: false, message: "처리 결과를 확인하지 못했어요. 새로고침 후 발급 내역부터 확인하세요." });
    } finally {
      sending.current = false;
      setWorking(false);
    }
  }

  return (
    <section className="surface-card min-w-0 space-y-3 p-4 text-sm leading-6 sm:p-6" aria-label="단톡방 초대 링크">
      <h2 className="flex items-center gap-2 text-[19px] font-extrabold tracking-tight">
        <Link2 aria-hidden size={21} className="shrink-0 text-[#244ff1]" />단톡방 초대 링크
      </h2>
      <p>단톡방에 링크 하나를 공유하세요. 각자 간편 로그인 후 가입할 수 있어요. 경기 참가 신청과 확정은 별도예요.</p>
      {notice && <p ref={feedback} role={notice.ok ? "status" : "alert"} className={notice.ok ? "rounded-xl bg-[#edf1ff] p-3 font-semibold text-[#17389f]" : warning}>{notice.message}</p>}
      {invitation && canCopy ? (
        <CopyInvitation invitation={invitation} dismiss={() => { setInvitation(null); setNotice(null); }} />
      ) : blocked || !links ? (
        <p className={warning}>{blocked || "발급 내역을 확인할 수 없어 새 링크 발급을 보류해요."}</p>
      ) : (
        <form method="post" onSubmit={submit}>
          <fieldset disabled={pending} className="min-w-0 space-y-3">
            <input type="hidden" name="action" value="create" />
            <label className="block min-w-0 space-y-1 font-bold">가입 후 이동할 곳
              <select name="match" className={field} defaultValue="" required={pilot}>
                <option value="" disabled={pilot}>{pilot ? "대관 확인이 끝난 경기를 선택하세요" : "전체 경기 목록"}</option>
                {games.map(game => <option key={game.id} value={game.id}>{shortDate(game.start_at)} · {game.title} · {game.remaining_slots}자리</option>)}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="min-w-0 space-y-1 font-bold">가입 한도
                <select name="limit" className={field} defaultValue={available === DIRECT_CAPACITY ? available : Math.min(4, available)} key={available}>
                  {Array.from({ length: available }, (_, i) => <option value={i + 1} key={i}>{i + 1}명</option>)}
                </select>
              </label>
              <label className="min-w-0 space-y-1 font-bold">유효 기간
                <select name="days" className={field} defaultValue={3}>
                  {Array.from({ length: 7 }, (_, i) => <option value={i + 1} key={i}>{i + 1}일</option>)}
                </select>
              </label>
            </div>
            <p className="text-[#556277]">지금 최대 {available}명까지 초대할 수 있어요. 단톡방과 모집자 초대 링크는 정원을 함께 써요. 링크를 만들면 지정한 인원만큼 가입 자리를 미리 확보해요. 전부 예약하면 일반 가입 자리가 남지 않아요. 경기와 연결하면 모집이 끝나거나 빈자리가 없을 때 가입이 보류돼요.</p>
            <label className={confirmation}><input name="confirmed" className={check} type="checkbox" required />공유할 단톡방과 인원을 확인했어요.</label>
            <Button type="submit" className="w-full">단톡방 링크 만들기</Button>
          </fieldset>
        </form>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-2 border-t border-[#e4e9f1] pt-2">
        <h3 className="text-base font-bold">링크별 가입 현황</h3>
        <Button type="button" variant="subtle" size="sm" disabled={pending} onClick={() => refresh(() => router.refresh())}>
          {pending ? "확인 중…" : "현황 새로고침"}
        </Button>
      </div>
      {!links ? <p role="alert">링크 목록을 불러오지 못했어요. 잠시 후 다시 확인하세요.</p> :
        links.length === 0 ? <p className="text-[#556277]">아직 발급한 단톡방 링크가 없어요.</p> :
        <ul className="divide-y divide-[#e4e9f1]">
          {links.map(item => {
            const game = games.find(game => game.id === item.matchId);
            const active = !item.revoked && item.remaining > 0;
            return (
              <li key={item.id} className="space-y-1 py-3 wrap-anywhere">
                <p className="font-bold">{game?.title ?? (item.matchId ? "지정 경기" : "전체 경기")} · {item.id.slice(0, 8)}</p>
                <p className="font-semibold text-[#17389f]">
                  가입 {item.joined} / {item.capacity}명 · {item.revoked ? "사용 중지" : item.joined === item.capacity ? "마감" :
                    !active ? "만료" : item.matchId && !game ? "경기 확인 필요" : "잔여 " + item.remaining + "명"}
                </p>
                <p className="text-[#556277]">{shortDate(item.createdAt)} 발급 · {shortDate(item.expiresAt)}까지</p>
                {active && <details>
                  <ExpandRow>이 링크만 중지</ExpandRow>
                  <form method="post" onSubmit={submit}>
                    <fieldset disabled={pending} className="min-w-0 space-y-3">
                      <input type="hidden" name="action" value="revoke" />
                      <input type="hidden" name="id" value={item.id} />
                      <label className={confirmation}>
                        <input name="confirmed" className={check} type="checkbox" required />
                        이 링크로 더 이상 가입할 수 없고 남은 정원이 반환됩니다. 기존 회원은 유지됩니다.
                      </label>
                      <Button type="submit" variant="secondary" className="w-full text-[#983311]">링크 중지 확인</Button>
                    </fieldset>
                  </form>
                </details>}
              </li>
            );
          })}
        </ul>}
      {links && links.length >= DIRECT_CAPACITY && <p className="text-[#556277]">사용 중인 링크를 먼저, 최대 {DIRECT_CAPACITY}개까지 표시해요.</p>}
    </section>
  );
}
