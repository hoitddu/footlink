import { cn } from "@/lib/utils";

export function MobileShell({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className="fl-shell app-bottom-nav-offset">
      <main id="main" className={cn("min-w-0 space-y-4", className)}>{children}</main>
    </div>
  );
}
