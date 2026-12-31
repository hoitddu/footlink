"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";

import { cn } from "@/lib/utils";

export const Sheet = Dialog.Root;
export const SheetTrigger = Dialog.Trigger;
export const SheetClose = Dialog.Close;

export function SheetContent({
  className,
  children,
  ...props
}: React.ComponentProps<typeof Dialog.Content>) {
  return (
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[60] bg-[#041e19]/55" />
      <Dialog.Content
        className={cn(
          "fixed bottom-0 left-1/2 z-[61] max-h-[calc(100dvh-1rem-env(safe-area-inset-top))] w-full max-w-[var(--app-width)] -translate-x-1/2 overflow-y-auto overscroll-contain rounded-t-[20px] bg-white px-5 pt-3 text-[#092e27] shadow-xl outline-none",
          "safe-bottom",
          className,
        )}
        {...props}
      >
        <div className="mx-auto mb-8 h-1 w-10 rounded-full bg-[#d4dfd9]" />
        <Dialog.Close className="absolute right-2 top-1 flex h-11 w-11 items-center justify-center rounded-full text-[#092e27] transition hover:bg-[#edf3f0]">
          <X className="h-5 w-5" />
          <span className="sr-only">닫기</span>
        </Dialog.Close>
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  );
}

export const SheetTitle = Dialog.Title;
export const SheetDescription = Dialog.Description;
