// Preserve Postgres microseconds for the (start_at, id) keyset.
export const FEED_PAGE_SIZE = 100;
export function parseFeedCursor(cursor: string) {
  const match = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d))\|([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})$/i.exec(cursor);
  return match && Number.isFinite(Date.parse(match[1])) ? { start:match[1], id:match[2] } : null;
}
