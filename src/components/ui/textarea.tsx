import { cn } from "@/lib/utils";

export function Textarea({
  className,
  ...props
}: React.ComponentProps<"textarea">) {
  return (
    <textarea
      className={cn(
        "flex min-h-28 w-full rounded-xl border border-[#becec7] bg-white px-3.5 py-3 text-base font-medium leading-6 text-[#092e27] outline-none transition placeholder:text-[#63736c] focus:border-[#087453] focus:ring-2 focus:ring-[#087453]/20",
        className,
      )}
      {...props}
    />
  );
}
