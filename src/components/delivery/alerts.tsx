import { BellRing } from "lucide-react";
import Link from "next/link";
import { ExpandRow } from "@/components/beta/expand-row";
import { alertCopy, deliveryLabel, type Alert } from "@/lib/alerts";
import { shortDate } from "@/lib/beta-safety";
import { createServerSupabaseClient, getServerAuthUser } from "@/lib/supabase/server";
import { AlertAction } from "./action";

const panel = "surface-card min-w-0 px-4 py-2 text-sm leading-6 sm:px-6";
export async function AlertPreference({owner}: {owner: string}) {
  const client = await createServerSupabaseClient();
  const {data,error} = await client.rpc("beta_alert_preference").abortSignal(AbortSignal.timeout(4000));
  if (error || typeof data !== "boolean") return <p className={panel}>이메일 알림 설정을 확인할 수 없어요. 다시 접속해 주세요.</p>;
  const available = process.env.FOOTLINK_EMAIL_OPT_IN === "ready";
  return (
    <section className={panel}>
      <h2 className="mt-2 text-base font-extrabold">경기 이메일 알림 · {data ? "켜짐" : "꺼짐"}</h2>
      <p className="my-2 text-muted">선택 사항이에요. 신청·참가·취소·안전 안내에 인증한 이메일을 사용하고, 발송 시 Resend로 주소와 안내 문구를 전달해요. 언제든 끌 수 있어요. <Link className="underline" href="/privacy">처리와 보관 안내</Link></p>
      {!available && <p className="pb-2 font-semibold">발송 준비 중이에요. 앱의 알림을 확인해 주세요.</p>}
      {(data || available) && <AlertAction owner={owner} enabled={data} />}
    </section>
  );
}

export async function AlertQueue({scope}: {scope: "operator" | "self" | "host"}) {
  if (!(await getServerAuthUser())) return null;
  const {data,error} = await (await createServerSupabaseClient()).rpc("beta_alerts",{p_scope:scope})
    .abortSignal(AbortSignal.timeout(5000));
  if (error || !Array.isArray(data)) return <p className={panel}>수신 확인 목록을 불러오지 못했어요. 잠시 후 다시 확인해 주세요.</p>;
  const operator = scope==="operator";
  const alerts = data as Alert[];
  if (!alerts.length && !operator) return null;
  const urgent = alerts.some(item=>item.escalate || ["incident","hold","cancelled"].includes(item.kind));
  return (
    <details className={panel} open={urgent || scope==="self"}>
      <ExpandRow icon={BellRing}>{operator ? "수신 확인 대기" : scope==="host" ? "확정 안내 미확인 선수" : "확인이 필요한 안내"} · {alerts.length}{alerts.length===100 && "+"}건</ExpandRow>
      {operator && <p className="mb-2 text-muted">실패·지연 건은 동의받은 개인 채널로 안내하세요. 수신이 확인된 건만 완료 처리하세요.</p>}
      {scope==="self" && <p className="mb-2 text-muted">알림을 확인해도 신청 상태는 바뀌지 않아요. <Link className="underline" href="/activity">내 활동 확인</Link></p>}
      <ul className="divide-y divide-[#e4e9f1]">
        {alerts.map(item=><li key={item.id} className="py-3">
          <p className="text-muted">{item.start_at && shortDate(item.start_at)+" 경기 · "}{item.recipient} {shortDate(item.created_at)} 안내</p>
          {item.escalate && <strong className="text-[#923415]">운영자 인계 필요</strong>}
          <p className="font-bold">{alertCopy[item.kind]}</p>
          {scope!=="self" && <p className="text-muted">{deliveryLabel[item.state]}</p>}
          {scope!=="host" && <AlertAction id={item.id} operator={operator} />}
        </li>)}
      </ul>
    </details>
  );
}
