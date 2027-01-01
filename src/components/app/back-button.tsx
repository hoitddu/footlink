"use client";

import Link from "next/link";
import { ChevronLeft } from "lucide-react";

import { cn } from "@/lib/utils";

const backButtonClassName =
  "flex size-[44px] shrink-0 items-center justify-center rounded-full border border-[#dfe5f0] bg-white hover:bg-[#edf1ff] text-[#101828] shadow-xs transition active:scale-95";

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
  const icon = <ChevronLeft className="size-[20px]" style={{ color: "#101828", stroke: "#101828" }} />;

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
