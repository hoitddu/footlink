import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { getEnrollmentAction } from "@/app/actions/account";
import { Practice } from "@/components/ops/practice";
import { isDemoDataSource } from "@/lib/app-config";

export const dynamic = "force-dynamic";

export default async function PracticePage() {
  if (!isDemoDataSource()) {
    const status = await getEnrollmentAction().catch(() => null);
    if (!status?.operator || status.suspended) {
      return (
        <p className="surface-card p-5" role="alert">
          {status ? "운영자만 볼 수 있어요." : "운영자 권한을 확인하지 못했어요."}{" "}
          <Link className="underline" prefetch={false} href="/account">내 계정</Link>
        </p>
      );
    }
  }

  return (
    <>
      <header className="fl-header">
        <Link className="grid size-11 place-items-center" href="/ops" prefetch={false} aria-label="서비스 운영으로 돌아가기">
          <ArrowLeft aria-hidden size={22} />
        </Link>
        <h1>가상 경기 연습</h1>
      </header>
      <Practice initialTime={new Date().toISOString()} />
    </>
  );
}
