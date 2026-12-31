import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center whitespace-nowrap rounded-2xl text-[15px] font-bold tracking-[-0.02em] transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087453] disabled:pointer-events-none disabled:opacity-50 active:scale-[0.98]",
  {
    variants: {
      variant: {
        default:
          "bg-[#092e27] text-white hover:bg-[#12483c]",
        secondary:
          "border border-[#ccdcd5] bg-white text-[#092e27] hover:bg-[#eff6f3]",
        ghost: "bg-transparent text-[#092e27] hover:bg-[#092e27]/5",
        subtle: "bg-[#edfad8] text-[#092e27] hover:bg-[#dff4bb]",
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
        "min-h-11 min-w-0 rounded-xl border px-1.5 py-2 text-[15px] font-bold tracking-tight transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087453] active:scale-[0.98]",
        selected
          ? "border-[#092e27] bg-[#092e27] text-white"
          : "border-[#d5e1da] bg-white text-[#405b51] hover:bg-[#f2f7f4]",
        className,
      )}
      {...props}
    />
  );
}
