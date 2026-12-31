"use client";
import { useActionState, type ReactNode } from "react";
import { opsAction, safetyAction } from "@/app/actions/beta";
import { Button } from "@/components/ui/button";

export function ActionForm({ children,label,operator=false,confirm,disabled=false }: {
  children: ReactNode; label: string; operator?: boolean; confirm?: string; disabled?: boolean;
}) {
  const [state, action, pending] = useActionState(operator ? opsAction : safetyAction, { ok: false, message:"" });
  return (
    <form className="space-y-3 text-sm leading-6" action={action}>
      {children}
      {confirm && <label className="flex min-h-11 items-center gap-2 font-medium">
        <input name="confirmed" type="checkbox" required className="size-5 shrink-0 accent-[#092e27]"/>{confirm}
      </label>}
      <Button type="submit" className="w-full" disabled={disabled || pending}>{pending ? "처리 중…" : label}</Button>
      {!pending && state.message && <p className={state.ok ? "text-[#105340]" : "text-[#963915]"}
        role={state.ok ? "status" : "alert"}>{state.message}
        {state.code && <strong className="mt-2 block select-all break-all text-lg">{state.code}</strong>}</p>}
    </form>
  );
}
