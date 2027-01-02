import Link from "next/link";
import { shortDate } from "@/lib/beta-safety";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { outcomes, type Outcome } from "./records";
import { CorrectionForm } from "./correction-form";

type MyRecord = { title: string; request_id: string; start_at: string; outcome: Outcome | null; disputed: boolean };

async function getRecords(): Promise<MyRecord[] | null> {
  try {
    const { data, error } = await (await createServerSupabaseClient()).rpc("my_attendance")
      .abortSignal(AbortSignal.timeout(5000));
    if (error || !Array.isArray(data)) return null;
    return data;
  } catch {
    return null;
  }
}

export async function PersonalAttendance() {
  const records = await getRecords();
  return (
    <section id="mine" className="surface-card scroll-mt-24 space-y-3 rounded-[18px] p-4 text-sm leading-6">
      <h2 className="text-lg font-bold">내 출석 기록</h2>
      <p>최근 90일간 내가 참가한 경기예요. 정정 요청은 운영자가 확인하고, 처리 중인 기록은 출석률에서 빠져요.</p>
      {!records ? <p role="alert">기록을 확인할 수 없어요. <a href="/attendance#mine" className="underline">다시 시도</a></p>
        : records.length ? records.map((item) => (
          <details key={item.request_id} className="border-t border-slate-200 pt-2">
            <summary className="min-h-11 cursor-pointer py-2 font-bold wrap-anywhere">
              {item.title} · {shortDate(item.start_at)} · {item.outcome ? outcomes[item.outcome] : "미확인"}
              {item.disputed && " · 정정 검토 중"}
            </summary>
            {item.disputed ? <Link className="inline-flex min-h-11 items-center underline" href="/safety">접수 내역 확인</Link>
              : <CorrectionForm requestId={item.request_id} />}
          </details>
        )) : <p className="text-slate-600">아직 확인할 출석 기록이 없어요.</p>}
      <Link className="inline-flex min-h-11 items-center underline" href="/account">이전 기록에 대한 권리 요청</Link>
    </section>
  );
}
