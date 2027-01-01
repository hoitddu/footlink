import Link from "next/link";
import { CalendarPlus, ClipboardCheck, Info } from "lucide-react";
import { EmptyActivity } from "@/components/activity/activity-controls";
import { ScreenHeader } from "@/components/app/screen-header";
import { Button } from "@/components/ui/button";
import { PersonalAttendance } from "@/components/attendance/personal-attendance";
import { AttendanceList } from "@/components/attendance/attendance-list";
import { parseRecords, type Attendance } from "@/components/attendance/records";
import { getAppDataSource } from "@/lib/app-config";
import { createServerSupabaseClient, getServerAuthUser } from "@/lib/supabase/server";

async function loadAttendance(demo: boolean): Promise<Attendance[] | "signed-out" | null> {
  if (demo) {
    return ["수원킥", "영통가드"].map((nickname, index) => ({
      match_id: "demo-match", title: "수원 풋살장", start_at: "2026-12-25T19:00:00+09:00",
      request_id: "demo-" + index, version: 1, nickname, confirmed: true, outcome: null, refunded: null,
    }));
  }
  try {
    if (!await getServerAuthUser()) return "signed-out";
    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase.rpc("beta_attendance_list").abortSignal(AbortSignal.timeout(5000));
    return error ? null : parseRecords(data);
  } catch {
    return null;
  }
}

export default async function AttendancePage() {
  const demo = getAppDataSource() === "demo";
  const rows = await loadAttendance(demo);
  return (
    <div className="space-y-4 text-[#101828]">
      <ScreenHeader href="/activity?tab=listings" ariaLabel="내 활동으로 돌아가기" />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-[14px] leading-[1.6] break-keep text-[#556277]">
          직접 모집한 최근 60일 경기와 이전에 처리하지 못한 취소·환불 건을 보여드려요. 환불은 당사자끼리 정산한 뒤 기록해 주세요.
          앱에서 돈이 이체되지 않아요.
        </p>
        <Button asChild variant="secondary" size="sm" className="hidden min-[960px]:inline-flex">
          <Link href="/create" prefetch={false}><CalendarPlus aria-hidden="true" size={16} className="mr-2" />다음 경기 모집하기</Link>
        </Button>
      </div>
      {demo && (
        <p className="flex items-start gap-2 rounded-[14px] bg-[#e8eeff] px-3.5 py-3 text-[13px] font-medium leading-5 text-[#2145c7]">
          <Info aria-hidden="true" className="mt-0.5 size-[16px] shrink-0" />
          예시 경기입니다. 새로고침하면 기록이 초기화돼요.
        </p>
      )}
      {!demo && rows !== "signed-out" && <PersonalAttendance />}
      {rows === null ? (
        <div role="alert" className="surface-card flex flex-wrap items-center justify-between gap-2 rounded-[18px] p-5">
          기록을 불러오지 못했어요.
          <Button asChild size="sm" variant="secondary"><a href="/attendance">다시 시도</a></Button>
        </div>
      ) : rows === "signed-out" ? (
        <EmptyActivity icon={ClipboardCheck} title="모집 계정으로 로그인해 주세요"
          hint="경기를 모집한 계정에서만 출석과 환불 기록을 볼 수 있어요.">
          <Button asChild><Link href="/account">계정 관리</Link></Button>
        </EmptyActivity>
      ) : rows.length ? (
        <AttendanceList initialRows={rows} demo={demo}
          key={rows.map((row) => [row.request_id, row.version, row.outcome, row.refunded, row.cancellation_requested_at, row.can_edit_attendance, row.refund_status].join("/")).join("|")} />
      ) : (
        <EmptyActivity icon={ClipboardCheck} title="출석을 확인할 지난 경기가 없어요"
          hint="경기가 시작되면 확정된 참가자의 출석을 기록할 수 있어요.">
          <Button asChild><Link href="/activity?tab=listings">내 모집 보기</Link></Button>
        </EmptyActivity>
      )}
      <Button asChild className="w-full min-[960px]:hidden">
        <Link href="/create" prefetch={false}><CalendarPlus aria-hidden="true" size={17} className="mr-2" />다음 경기 모집하기</Link>
      </Button>
    </div>
  );
}
