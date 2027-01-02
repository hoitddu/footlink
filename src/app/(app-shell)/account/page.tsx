import { TrustSharing } from "@/components/match/trust-summary";
import { WebPushSettings } from "@/components/delivery/web-push";
import { ReportTrouble } from "@/components/app/report-trouble";
import { AlertPreference } from "@/components/delivery/alerts";
import { SupportContact } from "@/components/beta/support-contact";
import { Mail } from "lucide-react";

import { kakaoOnlyMode, socialProviders } from "@/lib/social-config";
import { accountReturn } from "@/lib/account-return";
import { getEnrollmentAction } from "@/app/actions/account";
import { ScreenHeader } from "@/components/app/screen-header";
import { AccountPanel } from "@/components/profile/account-panel";
import { SettingsLinks } from "@/components/profile/settings-links";
import { isDemoDataSource } from "@/lib/app-config";
import { getServerAuthUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function AccountPage({ searchParams }: {
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const returnTo = accountReturn((await searchParams).returnTo);
  const demo = isDemoDataSource();
  const providers = socialProviders();
  const kakaoOnly = kakaoOnlyMode();
  const user = demo ? null : await getServerAuthUser();
  const status = user ? await getEnrollmentAction().catch(() => null) : null;
  const email = user?.email && user.email_confirmed_at && !user.is_anonymous ? user.email : null;

  return (
    <>
      <ScreenHeader href="/profile" ariaLabel="프로필로 돌아가기" />
      <div className="grid min-w-0 items-start gap-4 min-[960px]:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] min-[960px]:gap-6">
        <div className="min-w-0 space-y-4">
          {demo ? (
            <section className="surface-card space-y-4 p-5 sm:p-7">
              <span className="grid size-12 place-items-center rounded-[15px] bg-[#edf1ff] text-[#244ff1]">
                <Mail size={25} aria-hidden />
              </span>
              <h2 className="text-[22px] font-extrabold tracking-tight">이메일로 계정 관리</h2>
              <p className="text-[15px] leading-relaxed text-[#556277]">미리보기에서는 이메일 연결과 개인정보 요청을 사용할 수 없어요. 실제 개인정보는 입력하지 마세요.</p>
            </section>
          ) : (
            <>
            <AccountPanel providers={providers} kakaoOnly={kakaoOnly} key={user?.id ?? "guest"} owner={user?.id ?? null} email={email} returnTo={returnTo} />
            {user && email && (status?.enrolled || status?.operator) && <WebPushSettings key={user.id} />}
            {user && status?.enrolled && <TrustSharing key={"trust-" + user.id} />}
            {user && email && (status?.enrolled || status?.operator) && <AlertPreference owner={user.id} />}
            </>
          )}
        </div>
        <aside className="min-w-0 min-[960px]:sticky min-[960px]:top-[var(--app-sticky-top)]">
          <SettingsLinks account operator={status?.operator} />
          {!demo && <ReportTrouble area="account" />}
          {!demo && <SupportContact />}
        </aside>
      </div>
    </>
  );
}
