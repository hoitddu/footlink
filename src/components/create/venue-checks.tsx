import Link from "next/link";
import { isDemoDataSource } from "@/lib/app-config";
import { getCurrentProfile } from "@/lib/repositories/profiles";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { hasVacancy } from "@/lib/recruitment";
import { formatTimeRange } from "@/lib/utils";
import { VenueIdentity } from "@/components/match/venue-identity";
import { RevokeHostGameLink } from "@/components/app/host-game-link";
import { ReviewBooking } from "./review-booking";

export async function VenueChecks() {
  if (isDemoDataSource()) return null;
  const supabase = await createServerSupabaseClient();
  // RLS excludes held/nonpublic matches from the normal review queue.
  // eslint-disable-next-line react-hooks/purity -- current window for this private server render
  const cutoff = new Date(Date.now()).toISOString();
  const { data, error } = await supabase.from("matches")
    .select("id,creator_profile_id,status,remaining_slots,team_remaining,terms_version,title,address,lat,lng,venue_verified,venue_self_verified,start_at,duration_minutes")
    .eq("venue_confirmed", true).eq("on_hold", false).in("status", ["open", "matched"])
    .gt("start_at", cutoff).order("venue_verified").order("start_at").limit(100)
    .abortSignal(AbortSignal.timeout(5000));
  // A reviewer who never registered a profile can still check other people's games.
  // A failed lookup, however, cannot tell us whether this is their own booking.
  const profileId = data?.length
    ? await getCurrentProfile().then(profile => profile?.id ?? null).catch(() => undefined)
    : null;
  const hasOwnGame = profileId && data?.some(row => row.creator_profile_id === profileId);
  const solo = hasOwnGame
    ? await supabase.rpc("solo_venue_review_available").abortSignal(AbortSignal.timeout(5000))
    : null;
  const day = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "short", day: "numeric" });
  return (
    <section id="venue-checks" className="surface-card min-w-0 scroll-mt-20 space-y-3 rounded-[18px] p-4 text-sm leading-6">
      <h2 className="text-lg font-extrabold">구장 예약 대조</h2>
      <p>첫 30경기는 모두 대조하세요. 예약 원본은 저장하지 않아요. 운영자가 한 명이면 본인 경기의 예약도 직접 확인할 수 있어요.</p>
      {error || !data || profileId === undefined ? <p role="alert">예약 대조 목록을 불러오지 못했어요. 새로고침해 주세요.</p>
        : !data.length ? <p>진행 예정인 경기가 없어요.</p> : data.map(row => {
          const own = profileId !== null && row.creator_profile_id === profileId;
          const ownClosed = own && (row.status !== "open" || !hasVacancy(row));
          const label = !row.venue_verified ? "대조 전" : row.venue_self_verified ? "모집자인 운영자가 직접 확인" : "대조 완료";
          return (
            <details key={row.id + "-" + row.terms_version + "-" + row.venue_verified} className="border-t border-[#dce3ef] pt-2 wrap-anywhere">
              <summary className="min-h-11 cursor-pointer py-2 font-bold">{own && "내 경기 · "}{label} · {day.format(Date.parse(row.start_at))} {row.title}</summary>
              <p>{formatTimeRange(row.start_at, row.duration_minutes)} · {row.address}</p>
              <VenueIdentity venue={{name:row.title, address:row.address, lat:row.lat, lng:row.lng}} canSearch={false} />
              <RevokeHostGameLink matchId={row.id} />
              {ownClosed ? <p>빈자리가 있는 모집 중 경기만 직접 대조할 수 있어요.</p>
                : own && solo?.data !== true ? (
                solo?.error ? <p role="alert">본인 경기 확인 권한을 불러오지 못했어요. 새로고침해 주세요.</p>
                  : <p>운영자가 여러 명이면 다른 운영자가 대조해야 해요. 혼자 운영 중이라면 다시 로그인해 주세요.</p>
              ) : <>
                {own && <p className="font-semibold text-[#17389f]">{row.venue_verified
                  ? "대조를 해제하면 이 경기의 모집자 초대 링크도 중지돼요."
                  : "직접 확인하면 경기 화면에 모집자인 운영자가 확인한 사실이 표시돼요."}</p>}
                <ReviewBooking id={row.id} version={row.terms_version} verified={row.venue_verified} />
              </>}
              {own && <Link href={"/match/" + row.id} prefetch={false} className="inline-flex min-h-11 items-center font-bold text-[#1946cc] underline">내 경기 보기</Link>}
            </details>
          );
        })}
      {data?.length === 100 && <p>대조 전 경기를 우선하여 최대 100건까지 표시해요.</p>}
    </section>
  );
}
