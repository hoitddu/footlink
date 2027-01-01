import type { Profile } from "@/lib/types";

export function isProfileComplete(profile?: Profile | null) {
  return Boolean(profile?.nickname?.trim() && profile.age >= 19 && profile?.skill_level);
}
