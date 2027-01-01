"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import { opsAction, safetyAction, type Result } from "@/app/actions/beta";
import { InvitationCard } from "@/components/beta/invitation-card";
import { Button } from "@/components/ui/button";

// Queue rows can disappear after approval. A fresh GET reads totals and rows in
// one snapshot. Carry only a short-lived result kind, never a request or user ID.
const noticeKey = "footlink:ops-result";
const messages = {
  approve: "참가 취소를 승인했어요. 남은 정산 내역을 확인하세요.",
  refund: "환불 상태를 저장했어요. 실제 이체 내역은 별도로 확인하세요.",
};

export function OperatorQueue({ children }: { children: ReactNode }) {
  const notice = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(noticeKey);
      if (!raw || !notice.current) return;
      sessionStorage.removeItem(noticeKey);
      const [kind, timestamp] = raw.split("/");
      const age = Date.now() - Number(timestamp);
      if (!(age >= 0 && age < 30_000) || (kind !== "refund" && kind !== "approve")) return;
      notice.current.textContent = messages[kind];
      notice.current.focus({ preventScroll: true });
      notice.current.scrollIntoView({ block: "nearest" });
    } catch {
      // Storage is optional. The queue itself still reloads in private browsing.
    }
  }, []);
  return (
    <>
      <p ref={notice} tabIndex={-1} role="status" className="empty:hidden rounded-xl bg-[#edf1ff] p-3 text-sm font-medium text-[#17389f]" />
      {children}
    </>
  );
}

export function ActionForm({ children, label, operator = false, confirm, disabled = false, hostInvite = false }: {
  children: ReactNode; label: string; operator?: boolean; confirm?: string; disabled?: boolean; hostInvite?: boolean;
}) {
  const sending = useRef(false);
  const [state, setState] = useState<Result>({ ok: false, message: "" });
  const [invitationPath, setInvitationPath] = useState("/profile");
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || disabled || state.code) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const kind = data.get("action");
    let reloading = false;
    sending.current = true;
    setPending(true);
    try {
      const result = await (operator ? opsAction(data) : safetyAction(data));
      // Keep invalid reports and selected reasons in the form for correction.
      if (result.ok) form.reset();
      if (operator && result.ok && (kind === "refund" || kind === "approve")) {
        try { sessionStorage.setItem(noticeKey, kind + "/" + Date.now()); } catch { /* optional */ }
        window.location.reload();
        reloading = true;
        return;
      }
      if (operator && result.ok && kind === "invite" && result.code) {
        const match = String(data.get("value") ?? "");
        setInvitationPath(/^[a-f0-9-]{36}$/i.test(match) ? "/match/" + match : hostInvite ? "/create" : "/profile");
      }
      setState(result);
    } catch {
      setState({ ok: false, message: "처리 결과를 확인할 수 없어요. 접수 내역을 확인한 뒤 다시 시도해 주세요." });
    } finally {
      if (!reloading) {
        sending.current = false;
        setPending(false);
      }
    }
  }
  return (
    <form method="post" className="min-w-0 space-y-4 text-sm leading-6" onSubmit={submit}>
      <fieldset className="min-w-0 space-y-4" disabled={pending || Boolean(state.code)}>
        {children}
        {confirm && (
          <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl bg-[#f4f6fa] px-3 py-2.5 font-medium">
            <input name="confirmed" type="checkbox" required className="size-5 shrink-0 accent-[#244ff1]" />
            <span className="min-w-0 wrap-anywhere">{confirm}</span>
          </label>
        )}
      </fieldset>
      {state.ok && state.code ? (
        <InvitationCard code={state.code} path={invitationPath} dismiss={() => setState({ok:false, message:""})} />
      ) : <Button type="submit" className="w-full whitespace-normal" disabled={disabled || pending}>
        {pending ? "처리 중…" : label}
      </Button>}
      {!pending && !state.code && state.message && (
        <p className={state.ok ? "rounded-xl bg-[#edf1ff] p-3 font-medium text-[#17389f]" : "rounded-xl bg-[#fff0e9] p-3 font-medium text-[#923415]"}
          role={state.ok ? "status" : "alert"}>
          {state.message}
        </p>
      )}
    </form>
  );
}
