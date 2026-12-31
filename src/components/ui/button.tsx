import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center whitespace-normal text-center rounded-[14px] text-[15px] font-bold tracking-[-0.02em] transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#244ff1] disabled:pointer-events-none disabled:opacity-50 active:scale-[0.98]",
  {
    variants: {
      variant: {
        default:
          "bg-[#244ff1] text-white hover:bg-[#193ac4] shadow-[0_3px_8px_#244ff118]",
        secondary:
          "border border-[#d6deeb] bg-white text-[#101828] hover:bg-[#f2f5ff]",
        ghost: "bg-transparent text-[#101828] hover:bg-[#101828]/5",
        subtle: "bg-[#eef3ff] text-[#173cc5] hover:bg-[#e2eaff]",
      },
      size: {
        default: "min-h-12 px-4 py-2",
        sm: "min-h-11 px-3 py-2 text-sm",
        lg: "min-h-14 px-4 py-3 text-base",
        icon: "h-11 w-11 rounded-xl",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";

    return <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />;
  },
);

Button.displayName = "Button";

export { Button, buttonVariants };

// Used for both single-selection groups and optional position filters.
export function ChoiceButton({
  selected,
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { selected: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      className={cn(
        "min-h-11 min-w-0 rounded-xl border px-1.5 py-2 text-[15px] font-bold tracking-tight transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#244ff1] active:scale-[0.98]",
        selected
          ? "border-[#244ff1] bg-[#edf2ff] text-[#1a40d0] shadow-[inset_0_0_0_.5px_#244ff1]"
          : "border-[#d7deeb] bg-white text-[#47566e] hover:bg-[#f6f8fd]",
        className,
      )}
      {...props}
    />
  );
}
