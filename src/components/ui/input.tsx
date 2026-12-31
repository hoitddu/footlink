import { cn } from "@/lib/utils";

export function Input({ className, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      className={cn(
        "flex h-[3.125rem] min-w-0 w-full rounded-xl border border-[#becec7] bg-white px-3.5 text-base font-medium text-[#092e27] outline-none transition placeholder:text-[#63736c] focus:border-[#087453] focus:ring-2 focus:ring-[#087453]/20",
        className,
      )}
      {...props}
    />
  );
}
