import { supportEmail } from "@/lib/support-email";

export function SupportContact() {
  const email = supportEmail(process.env.FOOTLINK_SUPPORT_EMAIL);
  return (
    <div className="mt-3 min-w-0 rounded-xl bg-[#eef3ff] p-4 text-sm leading-6 text-[#34466c]">
      <strong className="block text-[#11254b]">로그인이나 신고가 어려운가요?</strong>
      {email ? (
        <p>
          운영자에게 이메일로 문의하세요. 인증번호나 비밀번호는 보내지 마세요.
          <a className="block min-h-11 py-2.5 font-bold text-[#1946cc] underline underline-offset-4 wrap-anywhere"
            href={`mailto:${email}`}>{email}</a>
        </p>
      ) : (
        <p>외부 문의 이메일이 아직 등록되지 않았어요. 초대를 받은 대화에서 운영자에게 연락해 주세요.</p>
      )}
    </div>
  );
}
