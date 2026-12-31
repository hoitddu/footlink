"use client";

import { useActionState, type ReactNode } from "react";

import { opsAction, safetyAction } from "@/app/actions/beta";
import { Button } from "@/components/ui/button";

export function ActionForm({ children, label, operator = false, confirm, disabled = false }: {
  children: ReactNode; label: string; operator?: boolean; confirm?: string; disabled?: boolean;
}) {
  const [state, action, pending] = useActionState(operator ? opsAction : safetyAction, { ok: false, message: "" });
  return (
    <form className="min-w-0 space-y-4 text-sm leading-6" action={action}>
      {children}
      {confirm && (
        <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl bg-[#f4f6fa] px-3 py-2.5 font-medium">
          <input name="confirmed" type="checkbox" required className="size-5 shrink-0 accent-[#244ff1]" />
          <span className="min-w-0 wrap-anywhere">{confirm}</span>
        </label>
      )}
      <Button type="submit" className="w-full whitespace-normal" disabled={disabled || pending}>
        {pending ? "처리 중…" : label}
      </Button>
      {!pending && state.message && (
        <p className={state.ok ? "rounded-xl bg-[#edf1ff] p-3 font-medium text-[#17389f]" : "rounded-xl bg-[#fff0e9] p-3 font-medium text-[#923415]"}
          role={state.ok ? "status" : "alert"}>
          {state.message}
          {state.code && <strong className="mt-2 block select-all break-all font-mono text-lg tracking-wide">{state.code}</strong>}
        </p>
      )}
    </form>
  );
}
