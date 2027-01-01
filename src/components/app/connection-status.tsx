"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

export function ConnectionStatus() {
  const router = useRouter();
  const [message, setMessage] = useState("");
  useEffect(() => {
    let timer: number | undefined;
    const offline = () => {
      window.clearTimeout(timer);
      setMessage("인터넷 연결이 끊겼어요. 제출한 내용은 다시 연결된 뒤 내 활동에서 확인하세요.");
    };
    const online = () => {
      setMessage("다시 연결됐어요. 재신청하기 전에 내 활동을 확인하세요.");
      router.refresh();
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setMessage(""), 6500);
    };
    if (!navigator.onLine) offline();
    window.addEventListener("offline", offline);
    window.addEventListener("online", online);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", online);
    };
  }, [router]);
  return <div role="status" className="pointer-events-none fixed inset-x-3 top-[max(8px,env(safe-area-inset-top))] z-[100] mx-auto max-w-sm rounded-2xl bg-[#101828] p-3 text-center text-sm font-semibold text-white shadow-lg empty:hidden">{message}</div>;
}
