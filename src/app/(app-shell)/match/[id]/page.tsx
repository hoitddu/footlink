import type { Metadata } from "next";
import { brand } from "@/lib/brand";
import { listingPreview, type PreviewFields } from "@/lib/listing-template";
import { assertDatabaseId } from "@/lib/listing-validation";
import { createPublicServerSupabaseClient } from "@/lib/supabase/server";
import { getAppDataSource } from "@/lib/app-config";
import { MatchDetailScreen } from "@/components/match/match-detail-screen";
import { getMatchDetailSnapshot } from "@/lib/repositories/matches";

type MatchPageProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

// Never derive a crawler preview from the signed-in user's private snapshot.
// An owner or participant can still see a held match which is hidden publicly.
export async function generateMetadata({ params }: MatchPageProps): Promise<Metadata> {
  const { id } = await params;
  let match = null;
  if (getAppDataSource() === "supabase") {
    try {
      assertDatabaseId(id);
      const { data, error } = await createPublicServerSupabaseClient().from("matches")
        .select("title,start_at,sport_type,region_slug,status,listing_type,setting,futsal_format,skill_level,fee,total_slots,remaining_slots,team_fee,team_remaining,venue_confirmed,on_hold")
        .eq("id", id).eq("status", "open").eq("on_hold", false)
        .abortSignal(AbortSignal.timeout(2500)).maybeSingle<PreviewFields>();
      if (!error && data) match = data;
    } catch { /* Unavailable or invalid listings use a generic card. */ }
  }
  const summary = listingPreview(match, Date.now());
  return {
    ...summary, robots: { index: false, follow: false },
    openGraph: { ...summary, images: [brand.share], siteName: "FootLink", locale: "ko_KR" },
    twitter: { ...summary, images: [brand.social], card: "summary_large_image" },
  };
}

export default async function MatchDetailPage({
  params,
  searchParams,
}: MatchPageProps) {
  const resolvedParams = await params;
  const resolvedSearchParams = await searchParams;
  const normalized = Object.fromEntries(
    Object.entries(resolvedSearchParams).map(([key, value]) => [
      key,
      Array.isArray(value) ? value[0] : value,
    ]),
  );
  // eslint-disable-next-line react-hooks/purity -- capture one request timestamp so SSR and hydration use the same reference time.
  const referenceNow = Date.now();
  const stateSnapshot =
    getAppDataSource() === "supabase"
      ? await getMatchDetailSnapshot(resolvedParams.id)
      : undefined;

  return (
    <MatchDetailScreen
      matchId={resolvedParams.id}
      referenceNow={referenceNow}
      searchParams={normalized}
      stateSnapshot={stateSnapshot}
    />
  );
}
