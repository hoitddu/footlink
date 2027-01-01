import { AlertQueue } from "@/components/delivery/alerts";
import { getAppDataSource } from "@/lib/app-config";
import { ActivityScreen } from "@/components/activity/activity-screen";

type ActivityPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function ActivityPage({ searchParams }: ActivityPageProps) {
  const resolved = await searchParams;
  const tab = Array.isArray(resolved.tab) ? resolved.tab[0] : resolved.tab;
  const highlight = Array.isArray(resolved.highlight) ? resolved.highlight[0] : resolved.highlight;
  const flash = Array.isArray(resolved.flash) ? resolved.flash[0] : resolved.flash;
  const dataSource = getAppDataSource();
  const refreshKey =
    dataSource === "supabase" ? [tab ?? "", highlight ?? "", flash ?? ""].join(":") : undefined;

  return (
    <>
    {dataSource==="supabase" && tab==="listings" && <AlertQueue scope="host" />}
    <ActivityScreen
      dataSource={dataSource}
      flash={
        flash as
          | "created"
          | "requested"
          | "accepted"
          | "confirmed"
          | "rejected"
          | "withdrawn"
          | "cleared"
          | "deleted"
          | undefined
      }
      highlight={highlight}
      initialTab={tab === "listings" ? "listings" : "requests"}
      refreshKey={refreshKey}
    />
    </>
  );
}
