import { cn } from "@/lib/utils";

export function MobileShell({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className="app-bottom-nav-offset relative mx-auto min-h-dvh w-full max-w-[var(--app-width)] bg-background px-4 pt-[max(0.75rem,env(safe-area-inset-top))] sm:shadow-[0_0_60px_#092e2709]">
      <main className={cn("space-y-4", className)}>{children}</main>
    </div>
  );
}
