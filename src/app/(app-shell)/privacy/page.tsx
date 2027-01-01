import { SupportContact } from "@/components/beta/support-contact";
import Link from "next/link";

import { ArrowRight, FileText } from "lucide-react";

import { ScreenHeader } from "@/components/app/screen-header";
import { CONSENT_VERSION } from "@/lib/current-profile-beta";

const sections = [
  {
    title: "초대 베타 이용 규칙",
    lines: [
      "풋링크는 수원에서 용병을 모집하는 팀과 선수를 연결합니다. 모집자와 신청자 모두 초대받은 만 19세 이상이어야 합니다. 초대 코드와 계정을 다른 사람에게 넘기지 마세요.",
      "예약한 경기장과 실제 비용, 취소 조건을 정확히 안내해 주세요. 참여 요청이나 연락처 공유만으로 자리가 확정되지 않습니다. 정산은 현장에서 당사자끼리 진행하세요.",
      "연락처는 해당 경기 조율에만 사용하세요. 무단 공유, 괴롭힘, 허위 모집과 부당한 금전 요구는 이용 제한 사유입니다. 위험한 상황에서는 현장을 벗어나 안전을 확보한 뒤 도움을 요청하세요.",
    ],
  },
  {
    title: "참여 시 수집하는 정보",
    lines: [
      "목록 조회·오류, 경기 상세 열람, 모집 시작 및 선택한 의견 항목을 기록해 베타 이용 현황을 파악합니다.",
      "초대 확인과 중복 이용 방지를 위해 계정 식별자, 초대 사용 기록, 성인 확인 및 동의 내역을 처리합니다. 브라우저 쿠키로 로그인 상태를 유지합니다.",
      "경기 연결과 신청 관리를 위해 닉네임, 입력한 나이, 실력, 선호 종목·지역, 모집·신청 내용과 처리 상태를 기록합니다. 필수 정보 수집에 동의하지 않아도 공개 경기 목록은 볼 수 있습니다.",
      "경기 일정, 장소와 주소, 비용, 모집 글과 모집자의 닉네임은 공개될 수 있습니다. 신청자의 닉네임, 연령대, 실력과 신청 메시지는 해당 모집자가 확인합니다. 공개 입력란에는 연락처나 개인 주소를 쓰지 마세요.",
    ],
  },
  {
    title: "선택 정보와 연락처 공유",
    lines: [
      "본인이 연결한 이메일은 인증과 계정 복구에 사용합니다. 이메일을 연결하지 않으면 쿠키 삭제나 로그아웃 후에는 기존 익명 계정에 접근할 수 없습니다.",
      "프로필에 휴대폰 번호나 오픈채팅 링크를 저장하는 것은 선택입니다. 모집할 때는 연락 수단 하나가 필요하며, 모집자가 연락 공유를 선택한 신청자만 해당 연락처를 확인합니다. 이미 복사한 정보는 회수할 수 없습니다.",
      "위치 권한을 허용하면 경기와의 거리를 계산할 때 해당 화면에서 현재 위치를 사용합니다. 권한을 거부해도 경기 검색이 가능합니다.",
      "지도를 열면 네이버 지도 서비스를 불러옵니다. 구장명 검색 시 네이버에 검색어를, 주소로 위치를 찾을 때 네이버클라우드에 구장 주소를 보냅니다. 길찾기를 선택하면 목적지 정보를 네이버 지도로 전달합니다. 검색란에 개인 주소나 연락처를 입력하지 마세요.",
      "구장 즐겨찾기는 프로필별로 현재 브라우저에 이름·주소·좌표를 최대 20곳까지 저장합니다. 프로필에서 해제하거나 사이트 데이터를 지우면 삭제됩니다. 공용 기기에서는 저장에 주의하세요.",
    ],
  },
  {
    title: "보관과 삭제",
    lines: [
      "계정과 활동 기록은 서버에 저장되며 브라우저 데이터를 지워도 서버 기록은 삭제되지 않습니다. 프로필의 선택 연락처를 지워도 이전에 올린 경기의 연락처는 별도로 남을 수 있습니다.",
      "운영자는 신고·문의 내용과 조치 이력을 확인해 안전 문제와 권리 요청을 처리합니다. 모집자는 출석·환불 여부를 기록할 수 있습니다. 삭제는 본인과 처리 대상을 확인한 후 운영자가 진행합니다.",
      "인증과 데이터 저장에는 Supabase를 사용합니다. 운영 책임자, 항목별 보관·파기 기한, 위탁과 국외 처리 범위는 정식 운영 전에 확정할 사항입니다.",
    ],
  },
];

export default function PrivacyPage() {
  return (
    <>
      <ScreenHeader href="/profile" ariaLabel="프로필로 돌아가기" />
      <div className="grid min-w-0 items-start gap-4 min-[960px]:grid-cols-[minmax(0,1fr)_minmax(0,2.3fr)] min-[960px]:gap-6">
        <aside className="surface-card min-w-0 p-4 sm:p-5 min-[960px]:sticky min-[960px]:top-[var(--app-sticky-top)]">
          <p className="mb-3 flex items-center gap-2 text-[14px] font-semibold text-[#556277]">
            <FileText size={18} aria-hidden className="shrink-0 text-[#244ff1]" />
            초대 베타 안내안 · {CONSENT_VERSION}
          </p>
          <nav aria-label="안내 목차" className="divide-y divide-[#e9edf5]">
            {sections.map(({ title }, index) => (
              <a key={title} className="flex min-h-11 items-center gap-3 py-2 font-semibold tracking-tight hover:text-[#244ff1]" href={`#section-${index}`}>
                <span aria-hidden className="text-[13px] font-extrabold tabular-nums text-[#244ff1]">0{index + 1}</span>
                <span className="min-w-0 wrap-anywhere text-[15px]">{title}</span>
              </a>
            ))}
            <a className="flex min-h-11 items-center gap-3 py-2 text-[15px] font-bold text-[#244ff1]" href="#rights">
              문의와 동의 철회 <ArrowRight aria-hidden size={16} />
            </a>
          </nav>
        </aside>
        <div className="min-w-0 space-y-4">
          <div className="surface-card divide-y divide-[#e4e9f1] px-5 sm:px-7">
            {sections.map(({ title, lines }, index) => (
              <section key={title} id={`section-${index}`} className="scroll-mt-[var(--app-sticky-top,96px)] space-y-3 py-6">
                <h2 className="flex items-center gap-2.5 text-[19px] font-extrabold tracking-tight">
                  <span aria-hidden className="text-[14px] font-extrabold tabular-nums text-[#244ff1]">0{index + 1}</span>
                  {title}
                </h2>
                {lines.map((line) => <p key={line} className="wrap-anywhere text-[15px] leading-[1.75] text-[#46546a]">{line}</p>)}
              </section>
            ))}
          </div>
          <section id="rights" className="scroll-mt-[var(--app-sticky-top,96px)] space-y-2 rounded-[18px] bg-[#101828] p-5 text-white sm:p-7">
            <h2 className="text-[19px] font-extrabold tracking-tight">개인정보 문의와 동의 철회</h2>
            <p className="text-[15px] leading-[1.7] text-[#e4e9f1]">사용 중인 계정으로 열람·정정·동의 철회·탈퇴 및 삭제를 요청할 수 있습니다.</p>
            <SupportContact />
            <div className="flex flex-wrap gap-x-5 text-[15px] font-bold text-[#c4fa35] underline underline-offset-4">
              <Link className="min-w-0 py-3" prefetch={false} href="/account">계정 관리에서 요청하기</Link>
              <Link className="min-w-0 py-3" href="/safety">처리 상태 보기</Link>
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
