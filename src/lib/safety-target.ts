import { shortDate } from "@/lib/beta-safety";
import { containsContact } from "@/lib/public-text";
import type { Match, Profile } from "@/lib/types";

function displayName(value: string, fallback: string) {
  const text = value.trim();
  return text && !containsContact(text) ? text : fallback;
}

export function safeNickname(nickname: string) {
  return displayName(nickname, "닉네임 비공개");
}

// The URL identifies records only. Labels always come from the visible game
// and the corresponding host or applicant, never from query-string labels.
export function safetyTarget(
  viewer: string,
  game: Pick<Match, "id" | "creator_profile_id" | "title" | "start_at">,
  person: Pick<Profile, "id" | "nickname">,
  applied: boolean,
) {
  const isHost = person.id === game.creator_profile_id;
  if (viewer === person.id || (!isHost && (viewer !== game.creator_profile_id || !applied))) return null;
  if (!Number.isFinite(Date.parse(game.start_at))) return null;
  return {
    matchId: game.id,
    targetId: person.id,
    role: isHost ? "모집자" : "신청자",
    nickname: safeNickname(person.nickname),
    title: displayName(game.title, "경기명 비공개"),
    kickoff: shortDate(game.start_at),
  };
}

export type SafetyTarget = NonNullable<ReturnType<typeof safetyTarget>>;
