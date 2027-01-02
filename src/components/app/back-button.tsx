"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";

import { cn } from "@/lib/utils";

const backButtonClassName =
  "flex size-[44px] shrink-0 items-center justify-center rounded-full hover:bg-accent-soft text-foreground transition active:scale-95";

export function BackButton({
  href,
  onClick,
  ariaLabel = "뒤로 가기",
  className,
}: {
  href?: string;
  onClick?: () => void;
  ariaLabel?: string;
  className?: string;
}) {
  const icon = <ArrowLeft className="size-[20px]" aria-hidden />;

  if (href) {
    return (
      <Link href={href} aria-label={ariaLabel} className={cn(backButtonClassName, className)}>
        {icon}
      </Link>
    );
  }

  return (
    <button type="button" onClick={onClick} aria-label={ariaLabel} className={cn(backButtonClassName, className)}>
      {icon}
    </button>
  );
}
