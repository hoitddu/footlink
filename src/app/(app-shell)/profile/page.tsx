import { ScreenHeader } from "@/components/app/screen-header";
import { EnrollmentGate } from "@/components/profile/enrollment-gate";
import { getAppDataSource } from "@/lib/app-config";
import { PlayerIdentity } from "@/components/profile/player-card";
import { SettingsLinks } from "@/components/profile/settings-links";
import { ProfileForm } from "@/components/profile/profile-form";

type ProfilePageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function ProfilePage({ searchParams }: ProfilePageProps) {
  const resolved = await searchParams;
  const requestedReturn = Array.isArray(resolved.returnTo) ? resolved.returnTo[0] : resolved.returnTo;
  const returnTo = requestedReturn && /^\/(home|activity|create|match\/[a-zA-Z0-9_-]+|notifications)(?:\?|$)/.test(requestedReturn)
    ? requestedReturn : undefined;
  const flash = Array.isArray(resolved.flash) ? resolved.flash[0] : resolved.flash;
  const dataSource = getAppDataSource();

  return (
    <>
      <ScreenHeader href={returnTo ?? "/home"} ariaLabel={returnTo ? "이전 화면으로 돌아가기" : "홈으로 돌아가기"} />
      <div className="grid min-w-0 items-start gap-4 min-[960px]:grid-cols-[minmax(0,0.8fr)_minmax(0,1.25fr)] min-[960px]:gap-6">
        <aside className="min-w-0 space-y-4">
          <PlayerIdentity demo={dataSource === "demo"} />
          <SettingsLinks />
        </aside>
        <EnrollmentGate>
          <ProfileForm
            dataSource={dataSource}
            returnTo={returnTo}
            flash={flash === "saved" ? "saved" : undefined}
          />
        </EnrollmentGate>
      </div>
    </>
  );
}
