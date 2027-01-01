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
        "inline-flex min-h-12 min-w-0 flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-[14px] px-2 py-2 text-[15px] font-bold tracking-tight transition",
        active ? "bg-[#101828] text-white shadow-sm" : "text-[#556277] hover:bg-white/80 hover:text-[#101828]",
      )}
    >
      {label}
      <span className={cn(
        "min-w-[24px] rounded-lg px-1.5 py-0.5 text-[13px] leading-5 font-extrabold tabular-nums",
        active ? "bg-[#c4fa35] text-[#101828]" : "bg-white text-[#556277]",
      )}>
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
    <section className="surface-card col-span-full flex flex-col items-center rounded-[18px] px-5 py-12 text-center break-keep min-[960px]:py-16">
      <div aria-hidden="true" className="relative mb-6 grid h-[90px] w-[152px] place-items-center">
        <div className="absolute inset-x-4 inset-y-2 rotate-[-9deg] rounded-[14px] bg-[#e7edff]" />
        <div className="absolute inset-x-5 inset-y-2 rotate-[6deg] rounded-[14px] bg-[#244ff1] shadow-lg shadow-blue-700/15">
          <div className="absolute inset-2 rounded-lg border border-white/40" />
          <div className="absolute inset-y-2 right-[25px] border-l border-dashed border-white/50" />
          <Icon className="absolute top-1/2 left-[43%] size-8 -translate-1/2 text-white" strokeWidth={1.9} />
        </div>
        <span className="absolute right-3 bottom-1 size-5 rounded-full border-[3px] border-white bg-[#c4fa35]" />
      </div>
      <h2 className="text-xl font-extrabold tracking-tight text-[#101828]">{title}</h2>
      <p className="mt-2 mb-6 text-[15px] leading-6 text-[#556277]">{hint}</p>
      {children}
    </section>
  );
}
