import Link from "next/link";
import { redirect } from "next/navigation";
import { ScreenHeader } from "@/components/app/screen-header";
import { OperatorHostForm } from "@/components/ops/operator-host-form";
import { getEnrollmentAction } from "@/app/actions/account";
import { isDemoDataSource } from "@/lib/app-config";

export const dynamic = "force-dynamic";

export default async function OperatorHostPage() {
  const status = isDemoDataSource() ? null : await getEnrollmentAction().catch(() => null);
  if (!status?.operator || !status.ownerId || status.suspended) {
    return <p className="surface-card p-5">운영자로 로그인한 뒤 등록할 수 있어요. <Link href="/account" className="underline">내 계정</Link></p>;
  }
  if (status.enrolled) redirect("/create");
  return <>
    <ScreenHeader href="/ops" ariaLabel="운영자 도구로 돌아가기" />
    <section className="surface-card mx-auto w-full max-w-xl space-y-4 p-5 sm:p-7">
      <h1 className="text-[22px] font-extrabold">모집자 프로필 등록</h1>
      <p className="text-[15px] leading-6">현재 운영자 계정으로 경기를 등록하고 참가 신청을 관리할 수 있어요. 프로필은 정원 100명 중 한 자리를 사용해요. 등록해도 초대 상태는 바뀌지 않아요.</p>
      <p className="rounded-xl bg-[#f1f4fa] p-3 text-sm leading-6">본인 경기의 대관 검토와 관련 신고 심사는 다른 운영자가 맡아야 해요. 혼자 테스트하려면 <Link href="/ops/practice" className="font-bold text-[#1946cc] underline">가상 경기 연습하기</Link>를 이용하세요.</p>
      <OperatorHostForm owner={status.ownerId} />
    </section>
  </>;
}
