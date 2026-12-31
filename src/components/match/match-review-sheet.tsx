"use client";

import { VenueTerms } from "@/components/match/venue-terms";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { getAgeBandLabel, getMatchPositionLabel, getSkillLevelLabel, getSportLabel } from "@/lib/constants";
import { formatPhoneNumber } from "@/lib/contact";
import type { CreateMatchInput, Match, Profile } from "@/lib/types";
import { formatFee, formatTimeRange } from "@/lib/utils";

const day = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  month: "long",
  day: "numeric",
  weekday: "short",
});

type Review = {
  pending: boolean;
  demo: boolean;
  onCancel: () => void;
  onConfirm: () => void;
} & (
  | { kind: "create"; match: CreateMatchInput; profile: Profile | null }
  | { kind: "join"; match: Match; profile: Profile }
);

export function MatchReviewSheet(props: Review) {
  const { match, profile, pending, demo, onCancel, onConfirm } = props;
  const creating = props.kind === "create";
  const attendee = props.kind === "join" ? props.profile : null;
  const details = [
    getSportLabel(match.sport_type ?? "futsal"),
    match.futsal_format,
    getSkillLevelLabel(match.skill_level),
    creating ? `${match.total_slots}명 모집` : "1명 신청",
  ].filter(Boolean);

  return (
    <Sheet open onOpenChange={(next) => { if (!next && !pending) onCancel(); }}>
      <SheetContent className="space-y-4">
        <header>
          <SheetTitle className="text-xl font-extrabold tracking-tight">
            {creating ? "모집 내용 확인" : "참여 내용 확인"}
          </SheetTitle>
          <SheetDescription className="mt-1 text-sm leading-5 text-[#50635d]">
            {demo
              ? "미리보기에서는 이 브라우저에만 기록돼요."
              : creating
                ? "경기 정보와 메모, 모집자 닉네임이 공개돼요."
                : "수락 여부는 같은 브라우저의 내 활동에서 확인하세요."}
          </SheetDescription>
        </header>

        <section className="space-y-3 rounded-2xl bg-[#eff5f1] p-4">
          <div>
            <p className="text-sm font-semibold text-[#366152]">{details.join(" · ")}</p>
            <h3 className="mt-1 text-lg font-bold">{match.title}</h3>
            {match.address && <p className="text-sm leading-5 text-[#50635d]">{match.address}</p>}
          </div>
          <time dateTime={match.start_at} className="flex flex-wrap gap-x-2 text-[15px] font-bold tabular-nums">
            <span>{day.format(new Date(match.start_at))}</span>
            <span>{formatTimeRange(match.start_at, match.duration_minutes)}</span>
          </time>
          <div className="flex items-center justify-between gap-2 border-t border-[#d5e3da] pt-2">
            <span className="text-sm text-[#456055]">1인 참가비</span>
            <strong className="text-lg">{match.fee === 0 ? "무료" : formatFee(match.fee)}</strong>
          </div>
          <VenueTerms match={match} />
        </section>

        {attendee ? (
          <div className="space-y-1.5 text-sm leading-5">
            <p className="font-bold">모집자에게 보이는 내 정보</p>
            <p>{attendee.nickname} · {getAgeBandLabel(attendee.age)} · {getSkillLevelLabel(attendee.skill_level)}</p>
            <p className="text-[#50635d]">
              요청을 보내도 자리는 바로 확정되지 않아요.
              {match.fee > 0 && " 참가비는 모집자와 직접 정산해 주세요."}
            </p>
          </div>
        ) : (
          <div className="space-y-2 text-sm leading-5">
            <p className="font-semibold">
              모집자 {profile?.nickname} · {match.position_targets.map(getMatchPositionLabel).join(" · ") || "포지션 무관"}
            </p>
            {match.note && <p className="whitespace-pre-wrap text-[#50635d]">{match.note}</p>}
            <div className="border-t border-[#e1e9e4] pt-3">
              <p className="font-bold">참여 요청을 수락하면 신청자에게 공유할 연락처</p>
              <p className="mt-1 text-[15px] font-medium [overflow-wrap:anywhere]">
                {match.contact_type === "phone" ? formatPhoneNumber(match.contact_link) : match.contact_link}
              </p>
            </div>
          </div>
        )}

        <div className="grid grid-cols-[1fr_1.65fr] gap-2">
          <Button type="button" size="lg" variant="secondary" className="px-1" disabled={pending} onClick={onCancel}>
            {creating ? "수정하기" : "취소"}
          </Button>
          <Button type="button" size="lg" className="px-1" disabled={pending} onClick={onConfirm}>
            {creating ? (pending ? "등록 중..." : "모집 글 올리기") : (pending ? "요청 중..." : "참여 요청 보내기")}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
