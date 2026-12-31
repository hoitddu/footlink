import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export function ActivityFilterButton({
  active,
  count,
  label,
  onClick,
}: {
  active: boolean;
  count: number;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "flex min-h-12 items-center justify-center gap-2 rounded-2xl px-2 py-2 font-bold transition",
        active
          ? "bg-[#092e27] text-white"
          : "bg-[#e6ece9] text-[#29483f] hover:bg-[#dce7e2]",
      )}
    >
      <span className="text-[15px] tracking-tight">{label}</span>
      <span
        className={cn(
          "min-w-6 rounded-full px-1.5 py-0.5 text-xs font-bold tabular-nums",
          active ? "bg-[#c5fb5c] text-[#092e27]" : "bg-white text-[#50635d]",
        )}
      >
        {count}
      </span>
    </button>
  );
}

export function EmptyActivity({
  icon: Icon,
  title,
  hint,
  children,
}: {
  icon: LucideIcon;
  title: string;
  hint: string;
  children: ReactNode;
}) {
  return (
    <section className="surface-card flex flex-col items-center rounded-[20px] px-4 py-9 text-center break-keep">
      <div className="mb-4 grid size-14 place-items-center rounded-full bg-[#e7f7cf] text-[#092e27]">
        <Icon aria-hidden="true" className="size-6" />
      </div>
      <h2 className="text-lg font-bold tracking-tight text-[#092e27]">{title}</h2>
      <p className="mt-1 mb-5 text-sm leading-6 text-[#50635d]">{hint}</p>
      {children}
    </section>
  );
}
