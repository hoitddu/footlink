import { cn } from "@/lib/utils";

export function Textarea({
  className,
  ...props
}: React.ComponentProps<"textarea">) {
  return (
    <textarea
      className={cn(
        "flex min-h-28 w-full rounded-xl border border-[#ccd5e5] bg-white px-3.5 py-3 text-base font-medium leading-6 text-[#101828] outline-none transition placeholder:text-[#66738a] focus:border-[#244ff1] focus:ring-2 focus:ring-[#244ff1]/20",
        className,
      )}
      {...props}
    />
  );
}
