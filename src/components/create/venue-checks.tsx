import { isDemoDataSource } from "@/lib/app-config";
import { createServerSupabaseClient } from "@/lib/supabase/server";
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
    .select("id,terms_version,title,address,lat,lng,venue_verified,start_at,duration_minutes")
    .eq("venue_confirmed", true).eq("on_hold", false).in("status", ["open", "matched"])
    .gt("start_at", cutoff).order("venue_verified").order("start_at").limit(100)
    .abortSignal(AbortSignal.timeout(5000));
  const day = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "short", day: "numeric" });
  return (
    <section className="surface-card min-w-0 space-y-3 rounded-[18px] p-4 text-sm leading-6">
      <h2 className="text-lg font-extrabold">구장 예약 대조</h2>
      <p>첫 30경기는 모두 대조하세요. 예약 원본은 저장하지 않아요. 직접 모집한 경기는 다른 운영자가 확인합니다.</p>
      {error || !data ? <p role="alert">예약 대조 목록을 불러오지 못했어요. 새로고침해 주세요.</p>
        : !data.length ? <p>진행 예정인 경기가 없어요.</p> : data.map(row => (
          <details key={row.id + "-" + row.terms_version + "-" + row.venue_verified} className="border-t border-[#dce3ef] pt-2 wrap-anywhere">
            <summary className="min-h-11 cursor-pointer py-2 font-bold">{row.venue_verified ? "대조 완료" : "대조 전"} · {day.format(Date.parse(row.start_at))} {row.title}</summary>
            <p>{formatTimeRange(row.start_at, row.duration_minutes)} · {row.address}</p>
            <VenueIdentity venue={{name:row.title, address:row.address, lat:row.lat, lng:row.lng}} canSearch={false} />
            <RevokeHostGameLink matchId={row.id} />
            <ReviewBooking id={row.id} version={row.terms_version} verified={row.venue_verified} />
          </details>
        ))}
      {data?.length === 100 && <p>대조 전 경기를 우선하여 최대 100건까지 표시해요.</p>}
    </section>
  );
}
