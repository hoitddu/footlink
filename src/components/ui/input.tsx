import { cn } from "@/lib/utils";

export function Input({ className, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      className={cn(
        "flex h-[3.125rem] min-w-0 w-full rounded-xl border border-[#ccd5e5] bg-white px-3.5 text-base font-medium text-[#101828] outline-none transition placeholder:text-[#66738a] focus:border-[#244ff1] focus:ring-2 focus:ring-[#244ff1]/20",
        className,
      )}
      {...props}
    />
  );
}
