import { cn } from "@/lib/utils";

export function Input({ className, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      className={cn(
        "flex h-[3.125rem] min-w-0 w-full rounded-xl border border-[#ccd5e5] bg-white px-3.5 text-base font-medium text-foreground outline-none transition placeholder:text-[#66738a] focus:border-accent focus:ring-2 focus:ring-accent/20",
        className,
      )}
      {...props}
    />
  );
}
