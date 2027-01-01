import { isDemoDataSource } from "@/lib/app-config";
import { parseFeedCursor } from "@/lib/feed-page";
import { getVisibleFeed } from "@/lib/repositories/matches";

const headers = {"Cache-Control":"private, no-store",Vary:"Cookie"};
export async function GET(request:Request) {
  const cursor = new URL(request.url).searchParams.get("cursor");
  if (isDemoDataSource() || !cursor || !parseFeedCursor(cursor)) return new Response(null,{status:400,headers});
  try {
    const {matches,nextCursor} = await getVisibleFeed({regionSlug:"suwon"},cursor);
    return Response.json({matches,nextCursor},{headers});
  } catch {
    return new Response(null,{status:503,headers});
  }
}
