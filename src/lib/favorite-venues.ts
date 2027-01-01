import { isSuwonPlace } from "@/lib/listing-validation";
import { containsContact } from "@/lib/public-text";

export type Venue = { name: string; address: string; lat: number; lng: number };
export const FAVORITE_LIMIT = 20;

// Save just the confirmed public venue, never a Match, a search result or a contact.
export function cleanVenue(input: unknown): Venue | null {
  if (!input || typeof input !== "object") return null;
  const { name, address, lat, lng } = input as Partial<Venue>;
  if (typeof name !== "string" || !name.trim() || name.length > 120 ||
      typeof address !== "string" || typeof lat !== "number" || typeof lng !== "number" ||
      name.includes("\0") || address.includes("\0") || containsContact(name) || containsContact(address) ||
      !isSuwonPlace({ address, lat, lng })) return null;
  return { name: name.trim(), address: address.trim(), lat, lng };
}

export function venueKey(venue: Venue) {
  return JSON.stringify([venue.name.trim(), venue.lat.toFixed(5), venue.lng.toFixed(5)]);
}

export function readFavorites(raw: string | null): Venue[] {
  if (!raw || raw.length > 40_000) return [];
  try {
    const items: unknown = JSON.parse(raw);
    if (!Array.isArray(items)) return [];
    const valid = new Map<string, Venue>();
    for (const item of items.slice(0, FAVORITE_LIMIT)) {
      const venue = cleanVenue(item);
      if (venue) valid.set(venueKey(venue), venue);
    }
    return Array.from(valid.values());
  } catch {
    return [];
  }
}
