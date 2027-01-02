import Link from "next/link";

export function MemberConsent() {
  return (
    <fieldset className="space-y-1 rounded-2xl bg-[#f4f6fa] p-4">
      <legend className="sr-only">필수 동의</legend>
      <Link href="/privacy" className="font-bold text-[#1946cc] underline" target="_blank" rel="noopener noreferrer">이용 규칙과 개인정보 처리 안내</Link>
      {[
        ["adult","만 19세 이상입니다."],
        ["consent","이용 규칙과 참여에 필요한 개인정보 수집·이용에 동의합니다."],
        ["sharing","경기 조율을 위해 신청 정보를 해당 모집자에게, 모집 연락처를 확정 선수에게 제공하는 데 동의합니다."],
      ].map(([name, label]) => <label key={name} className="flex min-h-11 cursor-pointer items-center gap-3 py-1.5">
        <input required type="checkbox" className="size-5 shrink-0 accent-[#244ff1]" name={name} />
        <span>{label} (필수)</span>
      </label>)}
      <p className="text-xs leading-5 text-[#536174]">동의하지 않아도 경기는 둘러볼 수 있어요. 모집 연락처는 경기 시작 전까지만 열려요. 최근 경기 기록 공유는 가입 후 내 계정에서 따로 선택할 수 있어요.</p>
    </fieldset>
  );
}
