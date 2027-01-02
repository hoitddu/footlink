"use client";

import { useState } from "react";
import { Copy } from "lucide-react";

export function InvitationCard({ code, path, dismiss }: { code: string; path: string; dismiss: () => void }) {
  const [status, setStatus] = useState("");
  const host = path === "/create";
  const player = path.startsWith("/match/");
  const message = [
    host ? "풋링크 수원 경기에 첫 모집자로 초대합니다." : player ? "풋링크 수원 경기에 선수로 초대합니다." : "풋링크 수원 경기에 초대합니다.",
    window.location.origin + path,
    "개인 초대 코드 " + code,
    "만 19세 이상만 참여할 수 있습니다. 코드는 발급 후 최대 7일간 한 번만 쓸 수 있으니 전달하지 마세요.",
    "Safari나 Chrome에서 열고 같은 브라우저에서 약관 확인과 이메일 인증을 마쳐 주세요.",
    host ? "예약한 수원 구장의 경기 정보를 등록해 주세요. 대관 확인 후 선수를 초대합니다."
      : player ? "경기 페이지에서 따로 신청해 주세요. 초대만으로 자리가 확정되지 않습니다."
      : "프로필을 작성한 뒤 모집하거나 경기에 신청해 주세요.",
  ].join("\n");

  async function copy() {
    try {
      await navigator.clipboard.writeText(message);
      setStatus("초대장을 복사했어요. 받는 사람을 한 번 더 확인하세요.");
    } catch {
      setStatus("아래 초대장 전체를 직접 선택해 복사하세요.");
    }
  }

  return (
    <section className="min-w-0 space-y-3 rounded-2xl border border-[#c9d4f6] bg-[#f4f7ff] p-3">
      <h3 className="font-extrabold text-[#142959]">{host ? "모집자용" : player ? "선수용" : "회원용"} 개인 초대장</h3>
      <p>한 사람에게만 개인 메시지로 보내세요. 단체방에 올리지 마세요. 닫거나 새로고침하면 코드를 다시 볼 수 없어요.</p>
      <textarea aria-label="한 명에게 보낼 초대장" className="block w-full resize-y rounded-xl border border-[#cdd8f4] bg-white p-3 text-base text-[#152445]" rows={7}
        readOnly spellCheck={false} onFocus={e => e.currentTarget.select()} value={message} />
      <p role="status" className="font-semibold text-[#17389f] empty:hidden">{status}</p>
      <button className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#244ff1] px-3 font-bold text-white" type="button" onClick={copy}>
        <Copy size={17} aria-hidden />개인 초대장 복사
      </button>
      <button type="button" className="min-h-11 w-full font-bold text-[#334155] underline" onClick={dismiss}>전달 완료 · 코드 닫기</button>
    </section>
  );
}
