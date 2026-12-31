import { LoaderCircle } from "lucide-react";
import { Wordmark } from "@/components/app/wordmark";

export function LoadingScreen() {
  return (
    <div role="status" className="mx-auto flex min-h-dvh flex-col items-center justify-center gap-5 text-[#092e27]">
      <Wordmark />
      <span className="flex items-center gap-2 font-semibold">
        <LoaderCircle className="motion-safe:animate-spin" size={18} />불러오는 중이에요
      </span>
    </div>
  );
}
