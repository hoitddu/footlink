import { SupportContact } from "@/components/beta/support-contact";
import Link from "next/link";

import { ArrowRight, FileText } from "lucide-react";

import { ScreenHeader } from "@/components/app/screen-header";
import { CONSENT_VERSION } from "@/lib/current-profile-beta";

import { incompletePolicy, policyLabels, publicPolicy } from "@/lib/support-email";

export const dynamic = "force-dynamic";

const baseSections = [
  {
    title: "풋링크 이용 규칙",
    lines: [
      "풋링크는 수원·화성(동탄 포함)·오산·평택·안양·용인·안산에서 경기 참가자를 모집하는 팀과 선수를 연결합니다. 모집자와 신청자 모두 만 19세 이상이어야 합니다. 일반 가입이 열려 있고 정원이 남아 있으면 초대 코드 없이 가입할 수 있습니다. 인증된 운영자는 같은 동의를 거쳐 모집자로 등록할 수 있습니다. 성인 확인은 본인 진술에 따릅니다. 단체 초대 링크는 초대받은 모임 안에서만 사용하세요. 개인 초대 코드와 계정을 다른 사람에게 넘기지 마세요.",
      "예약한 경기장과 실제 비용, 취소 조건을 정확히 안내해 주세요. 새 신청은 모집자가 참가를 확정한 시점에 참석이 결정됩니다. 기존 두 단계 신청은 표시된 기한이 유지됩니다. 정산은 현장에서 당사자끼리 진행하세요.",
      "연락처는 해당 경기 조율에만 사용하세요. 무단 공유, 괴롭힘, 허위 모집과 부당한 금전 요구는 이용 제한 사유입니다. 위험한 상황에서는 현장을 벗어나 안전을 확보한 뒤 도움을 요청하세요.",
    ],
  },
  {
    title: "참여 시 수집하는 정보",
    lines: [
      "회원의 목록 조회·오류, 경기 상세 열람, 모집 시작 및 선택한 의견을 별도 식별자로 기록해 서비스를 개선합니다. 비회원 유입 집계가 켜진 경우 방문·상세 조회·신청 시작과 초대 제한은 개인별 링크, 검색어와 연락처 없이 일별 건수로 집계합니다. 집계를 켜면 초대 진입·로그인 시도·가입 화면과 오류 건수도 운영 화면에서 최근 15분 단위로 확인합니다. 이름, 입력 내용, 로그인 정보와 링크 원문은 이 집계에 포함하지 않습니다. 브라우저에서 추적 거부(DNT)를 설정하면 집계 요청을 보내지 않습니다.",
      "초대 확인과 중복 이용 방지를 위해 계정 식별자, 초대 사용 기록, 성인 확인, 수집·이용 및 제3자 제공 동의 여부와 버전, 동의 시각을 기록합니다. 브라우저 쿠키로 로그인 상태를 유지합니다.",
      "경기 연결과 신청 관리를 위해 닉네임, 입력한 나이, 실력, 선호 종목·지역, 모집·신청 내용과 처리 상태를 기록합니다. 필수 정보 수집에 동의하지 않아도 공개 경기 목록은 볼 수 있습니다.",
      "경기 일정, 장소와 주소, 비용, 모집 글과 모집자의 닉네임은 공개될 수 있습니다. 신청자의 닉네임, 연령대, 실력과 신청 메시지는 해당 모집자가 확인합니다. 공개 입력란에는 연락처나 개인 주소를 쓰지 마세요.",
    ],
  },
  {
    title: "계정 복구·알림과 연락처 제공",
    lines: [
      "간편 로그인 시 인증용 계정이 생성되며 로그인에 선택한 서비스에서 계정 식별자와 인증된 이메일을 받습니다. 제공자 동의 화면에 따라 프로필 이름·사진이 인증 시스템에 전달될 수 있습니다. 서비스에서 공개할 닉네임은 직접 정합니다. 가입을 완료하지 않은 인증 계정도 삭제를 요청할 수 있습니다. 초대 링크는 로그인 후 이어서 가입하도록 해당 탭에 최대 15분 동안 임시로 저장하며 가입을 마치면 지웁니다.",
      "모집·신청 및 프로필 저장에는 인증된 이메일이 필요합니다. 카카오로 가입했다면 다른 기기에서도 같은 카카오계정으로 다시 로그인하세요. 별도 이메일 인증을 사용할 때는 재요청 가능 시각을 브라우저에 60초간 기록합니다.",
      "웹 푸시는 선택 사항입니다. 기기에서 켜면 계정과 로그인 세션에 연결한 브라우저 구독 주소와 전송용 키를 보관합니다. 알림이 발생하면 브라우저의 푸시 서비스(Apple, Google, Mozilla 또는 Microsoft)를 통해 새 소식이 있다는 안내만 보냅니다. 알림 본문에는 이름, 장소나 연락처를 넣지 않습니다. 브라우저에 따라 국외에서 처리될 수 있습니다.",
      "내 계정에서 이 기기의 푸시를 끄거나 로그인 세션이 삭제되면 해당 구독을 삭제합니다. 푸시를 거부해도 앱 알림함과 경기 기능을 이용할 수 있습니다.",
      ...(process.env.FOOTLINK_EMAIL_OPT_IN === "ready" ? ["경기 이메일 알림을 별도로 선택하면 인증된 이메일 주소와 안내 문구를 발송사 Resend에 전달합니다. 알림 수신은 계정 화면에서 해제할 수 있습니다."] : []),
      "프로필에 휴대폰 번호나 오픈채팅 링크를 저장하는 것은 선택입니다. 모집할 때는 연락 수단 하나가 필요하며, 확정된 선수만 경기 조율을 위해 해당 연락처를 경기 시작 전까지 볼 수 있습니다. 취소 승인·차단·보류 시 열람이 중지됩니다. 이미 복사한 정보는 회수할 수 없습니다. 참가자는 경기 종료 후 지체 없이 복사본을 삭제해 주세요.",
      "위치 권한을 허용하면 경기와의 거리를 계산할 때 해당 화면에서 현재 위치를 사용합니다. 권한을 거부해도 경기 검색이 가능합니다.",
      "지도를 열면 네이버 지도 서비스를 불러옵니다. 구장명 검색 시 네이버에 검색어를, 주소로 위치를 찾을 때 네이버클라우드에 구장 주소를 보냅니다. 길찾기를 선택하면 목적지 정보를 네이버 지도로 전달합니다. 검색란에 개인 주소나 연락처를 입력하지 마세요.",
      "구장 즐겨찾기는 프로필별로 현재 브라우저에 이름·주소·좌표를 최대 20곳까지 저장합니다. 프로필에서 해제하거나 사이트 데이터를 지우면 삭제됩니다. 공용 기기에서는 저장에 주의하세요.",
    ],
  },
  {
    title: "보관과 삭제",
    lines: [
      "운영자는 계정별로 접근 권한을 제한하고, 전송 구간을 암호화하며, 신고·접근 제한과 초대 승인 내역을 확인합니다. 쿠키는 브라우저에서 거부하거나 삭제할 수 있습니다. 로그인과 초대 이어가기가 제한될 수 있습니다.",
      "계정과 활동 기록은 서버에 저장되며 브라우저 데이터를 지워도 서버 기록은 삭제되지 않습니다. 프로필의 선택 연락처를 지워도 이전에 올린 경기의 연락처는 별도로 남을 수 있습니다.",
      "내 계정에서 경기 기록 공유에 동의하면 내 신청을 검토하는 모집자에게 출석 경기 수와 무단 불참률을, 내 경기에 신청할 수 있는 회원에게 진행 경기 수와 전체 취소율을 보여 줍니다. 동의 전 기록을 포함한 최근 90일 중 해당 역할의 집계 대상이 5경기 이상일 때만 표시합니다. 개별 경기 내역과 정정 검토 중인 기록은 공유하지 않습니다. 공유는 기본으로 꺼져 있으며 언제든 끄면 이후 조회가 중단됩니다.",
      "불편 알리기를 직접 누르면 해당 단계의 누적 건수가 운영 화면에 표시됩니다. 운영자는 신고·문의 내용과 조치 이력을 확인해 안전 문제와 권리 요청을 처리합니다. 모집자는 출석·환불 여부를 기록할 수 있습니다. 삭제는 본인과 처리 대상을 확인한 후 운영자가 진행합니다.",
      "인증과 데이터 저장에는 Supabase를 사용합니다. 권리 요청의 접수와 실제 삭제는 별개입니다. 처리 중인 경기·환불이나 보존 사유가 있으면 처리 범위와 남은 기간을 안내합니다. 파기 후 복구 확인 시 삭제된 정보가 다시 노출되지 않도록 점검합니다.",
    ],
  },
];

export default function PrivacyPage() {
  const policy = publicPolicy(process.env);
  const remaining = incompletePolicy(process.env).map(key => policyLabels[key]);
  const sections = [...baseSections, {
    title: "운영 책임자·파기 기한·위탁과 국외 처리",
    lines: policy ? [
      `운영 및 개인정보 보호 책임자 · ${policy.owner} · ${policy.email}`,
      `항목별 보관 기간과 파기 방법 · ${policy.retention}`,
      `처리 위탁 · ${policy.processors}`,
      `국외 처리 · ${policy.transfer}`,
    ] : ["필수 안내를 게시하기 전에는 신규 초대를 받지 않습니다.",
      `확인 중인 항목 · ${remaining.join(" · ")}`],
  }];
  return (
    <>
      <ScreenHeader href="/profile" ariaLabel="프로필로 돌아가기" />
      <div className="grid min-w-0 items-start gap-4 min-[960px]:grid-cols-[minmax(0,1fr)_minmax(0,2.3fr)] min-[960px]:gap-6">
        <aside className="surface-card min-w-0 p-4 sm:p-5 min-[960px]:sticky min-[960px]:top-[var(--app-sticky-top)]">
          <p className="mb-3 flex items-center gap-2 text-[14px] font-semibold text-[#556277]">
            <FileText size={18} aria-hidden className="shrink-0 text-[#244ff1]" />
            {policy ? "개인정보 처리방침" : "초대 준비 중"} · {CONSENT_VERSION}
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
                {lines.map((line) => <p key={line} className="whitespace-pre-line wrap-anywhere text-[15px] leading-[1.75] text-[#46546a]">{line}</p>)}
              </section>
            ))}
          </div>
          <section id="rights" className="scroll-mt-[var(--app-sticky-top,96px)] space-y-2 rounded-[18px] bg-[#101828] p-5 text-white sm:p-7">
            <h2 className="text-[19px] font-extrabold tracking-tight">개인정보 문의와 동의 철회</h2>
            <p className="text-[15px] leading-[1.7] text-[#e4e9f1]">사용 중인 계정 또는 운영 문의처로 열람·정정·처리 정지·동의 철회·탈퇴 및 삭제를 요청할 수 있습니다. 대리인은 문의처로 본인 확인과 위임 절차를 먼저 문의해 주세요.</p>
            <p className="text-[15px] leading-[1.7] text-[#e4e9f1]">본인 또는 정당한 대리인은 아래 문의처로 권리를 행사할 수 있습니다. 답변에 이의가 있으면 같은 창구에 재검토를 요청하세요. 비밀번호, 인증번호, 신분증을 메일로 보내지 마세요.</p>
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
