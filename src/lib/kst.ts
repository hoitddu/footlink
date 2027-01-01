// Matches in Suwon use Korea Standard Time irrespective of the server or viewer's time zone.
export const KST_DAY_MS = 24 * 60 * 60 * 1000;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

export function kstDateId(timestamp: number): string {
  return new Date(timestamp + KST_OFFSET_MS).toISOString().slice(0, 10);
}

export function kstWeekday(timestamp: number): number {
  return new Date(timestamp + KST_OFFSET_MS).getUTCDay();
}

export function kstStartOfDay(timestamp: number): number {
  return Math.floor((timestamp + KST_OFFSET_MS) / KST_DAY_MS) * KST_DAY_MS - KST_OFFSET_MS;
}

export function normalizeKstDate(value?: string): string | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return undefined;
  }

  // Date.parse can silently roll over impossible dates, e.g. February 30.
  const timestamp = Date.parse(`${value}T00:00:00+09:00`);
  return Number.isFinite(timestamp) && kstDateId(timestamp) === value ? value : undefined;
}
