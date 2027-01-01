import { buildContextQuery } from "@/lib/context";
import type { FeedContext } from "@/lib/types";

// Restore a map selection with a public game ID. Keep the viewer's GPS out of URLs.
export function feedQuery(context: FeedContext, map = false, selected?: string | null) {
  const query = buildContextQuery({ ...context, lat: undefined, lng: undefined });
  if (!map) return query;
  const anchor = selected && /^[\w-]{1,80}$/.test(selected) ? `&venue=${selected}` : "";
  return `${query}&view=map${anchor}`;
}
