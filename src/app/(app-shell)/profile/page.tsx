import { getAppDataSource } from "@/lib/app-config";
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
    <ProfileForm
      dataSource={dataSource}
      returnTo={returnTo}
      flash={flash === "saved" ? "saved" : undefined}
    />
  );
}
