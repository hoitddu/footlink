import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { AttendanceList } from "@/components/attendance/attendance-list";
import { parseRecords, type Attendance } from "@/components/attendance/records";
import { getAppDataSource } from "@/lib/app-config";
import { createServerSupabaseClient, getServerAuthUser } from "@/lib/supabase/server";

async function loadAttendance(demo: boolean): Promise<Attendance[] | "signed-out" | null> {
  if (demo) {
    return ["수원킥", "영통가드"].map((nickname, index) => ({
      match_id: "demo-match", title: "수원 풋살장", start_at: "2026-12-25T19:00:00+09:00",
      request_id: "demo-" + index, nickname, confirmed: true, outcome: null, refunded: null,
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
    <section className="space-y-4 text-[#092e27]">
      <Link href="/activity" className="inline-flex min-h-11 items-center gap-2 text-sm font-bold"><ArrowLeft size={16} />내 활동</Link>
      <h1 className="text-[26px] font-extrabold tracking-tight">출석과 환불 기록</h1>
      <p className="text-sm leading-6 text-[#50635d]">
        최근 60일 동안 직접 모집한 경기의 참가 결과를 확인해 주세요. 환불은 당사자끼리 정산한 후 기록해 주세요. 앱에서 돈이 이체되지 않아요.
      </p>
      {demo && <p className="rounded-xl bg-[#e6efea] p-3 text-sm">예시 경기입니다. 새로고침하면 기록이 초기화돼요.</p>}
      {rows === null ? (
        <div role="alert" className="surface-card rounded-2xl p-4">
          기록을 불러오지 못했어요.
          <a href="/attendance" className="ml-3 inline-flex min-h-11 items-center font-semibold underline">다시 시도</a>
        </div>
      ) : rows === "signed-out" ? (
        <div className="surface-card rounded-2xl p-4">
          경기 모집에 사용한 계정으로 로그인해 주세요.
          <Link href="/account" className="inline-flex min-h-11 items-center font-semibold underline">계정 관리</Link>
        </div>
      ) : rows.length ? (
        <AttendanceList initialRows={rows} demo={demo}
          key={rows.map((row) => [row.request_id, row.outcome, row.refunded].join("/")).join("|")} />
      ) : (
        <p className="surface-card rounded-2xl px-4 py-8 text-center">출석을 확인할 지난 경기가 없어요.</p>
      )}
      <Link href="/create" prefetch={false} className="flex min-h-12 items-center justify-center rounded-2xl bg-[#092e27] font-bold text-white">
        다음 경기 모집하기
      </Link>
    </section>
  );
}
