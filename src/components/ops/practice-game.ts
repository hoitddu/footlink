import { createMatch } from "@/lib/demo-state/store";
import { KST_DAY_MS, kstDateId, normalizeKstDate } from "@/lib/kst";
import { containsContact } from "@/lib/public-text";
import type { DemoAppState, Profile } from "@/lib/types";
import { buildKoreaDateTime, isPastKoreaDateTime } from "@/lib/utils";

export const host = "captain";
const players: Profile[] = [host, "lime", "blue"].map((id, i) => ({
  id, nickname: ["모집자", "초록별", "파랑새"][i],
  role: i === 0 ? "captain" : "player", preferred_regions: ["suwon"], skill_level: "low", age: 26 + i,
}));

// Deliberately separate from the site-wide demo provider and its persistent store.
export function emptyPractice(): DemoAppState {
  return { currentProfileId: host, profiles: players, regions: [], matches: [], participationRequests: [], notifications: [] };
}

export function sample(now: number) {
  return {
    venue: "영통 연습구장", date: kstDateId(now + KST_DAY_MS), time: "20:00", slots: "2", fee: "10000",
    policy: "우천 시 경기 취소 및 전액 환불", safety: "풋살화와 정강이 보호대 착용",
  };
}

export function openPractice(fields: ReturnType<typeof sample>) {
  const { date, time, slots, fee } = fields;
  const [venue, cancelPolicy, safety] = [fields.venue, fields.policy, fields.safety].map(value => value.trim());
  if (!venue || !cancelPolicy || !safety) throw new Error("구장 이름, 환불 기준과 안전 수칙을 입력하세요.");
  if ([venue, cancelPolicy, safety].some(containsContact)) throw new Error("전화번호, 이메일, 링크를 지워 주세요.");
  const start = buildKoreaDateTime(date, time);
  if (!normalizeKstDate(date) || !time || isPastKoreaDateTime(start)) throw new Error("현재보다 늦은 경기 시작 시각을 선택하세요.");
  if (!/^[12]$/.test(slots) || !/^\d{1,6}$/.test(fee)) throw new Error("모집 인원과 1인 참가비를 확인하세요.");
  return createMatch(emptyPractice(), {
    title: venue, address: venue, region_slug: "suwon", lat: 0, lng: 0,
    listing_type: "mercenary", sport_type: "futsal", futsal_format: "5vs5", mode: "solo", setting: "indoor",
    start_at: start, duration_minutes: 120, venue_rules: safety, cancel_policy: cancelPolicy,
    settlement: "onsite", fee: Number(fee), total_slots: Number(slots), remaining_slots: Number(slots),
    min_group_size: 1, max_group_size: 1, skill_level: "low", position_targets: [], note: "",
    // The demo engine expects a normalized value. This sentinel is never rendered or linked.
    contact_type: "phone", contact_link: "010" + "0".repeat(8),
  }).state;
}
