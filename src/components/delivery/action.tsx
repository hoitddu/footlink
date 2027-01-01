"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { acknowledgeAlert, changeAlertPreference } from "@/app/actions/alerts";

type Props = { owner: string; enabled: boolean } | { id: string; operator: boolean };
export function AlertAction(props: Props) {
  const [saving, start] = useTransition();
  const [failed, setFailed] = useState(false);
  const router = useRouter();
  const label = "owner" in props ? props.enabled ? "이메일 알림 끄기" : "동의하고 이메일 알림 켜기"
    : props.operator ? "직접 수신 확인 완료" : "안내 확인했어요";
  return (
    <div>
      <button type="button" className="min-h-11 font-bold text-[#244ff1] disabled:text-muted" disabled={saving}
        onClick={() => {
          if ("operator" in props && props.operator && !window.confirm("상대방이 안내를 받았다고 직접 확인했나요? 발송만 한 경우에는 취소하세요.")) return;
          setFailed(false);
          start(async () => {
            try {
              const ok = await ("owner" in props ? changeAlertPreference(props.owner,!props.enabled) : acknowledgeAlert(props.id));
              if (ok) return router.refresh();
            } catch { /* Only show a confirmed result after refreshing authoritative state. */ }
            setFailed(true);
          });
        }}>{saving ? "확인 중…" : label}</button>
      {failed && <p role="alert" className="text-[#923415]">변경 결과를 확인하지 못했어요. 새로고침 후 다시 확인하세요.</p>}
    </div>
  );
}
