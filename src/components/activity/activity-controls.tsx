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
        "-mb-px inline-flex min-h-12 min-w-0 flex-wrap items-center justify-center gap-x-1.5 gap-y-1 border-b-[3px] px-1 py-2 font-bold tracking-tight transition-colors",
        active ? "border-accent text-accent" : "border-transparent text-muted hover:text-foreground",
      )}
    >
      {label}
      <span className={cn(
        "min-w-5 rounded-md px-1.5 text-[13px] leading-5 font-bold tabular-nums",
        active ? "bg-accent-soft text-accent" : "bg-surface-strong text-muted",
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
    <section className="surface-card col-span-full flex flex-col items-center px-5 py-12 text-center break-keep min-[960px]:py-16">
      <div aria-hidden="true" className="mb-5 grid size-16 place-items-center rounded-full bg-accent-soft text-accent">
        <Icon className="size-8" strokeWidth={1.8} />
      </div>
      <h2 className="text-xl font-extrabold tracking-tight">{title}</h2>
      <p className="mt-2 mb-6 text-[15px] leading-6 text-muted">{hint}</p>
      {children}
    </section>
  );
}
