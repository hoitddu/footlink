"use client";

import { useState } from "react";
import { assignedRoles, hasRoleSpace, roleLabel } from "@/lib/recruitment";
import { Info, LockKeyhole } from "lucide-react";
import { MatchSummary } from "@/components/activity/match-ticket";
import styles from "@/components/match/match-layout.module.css";
import { VenueTerms } from "@/components/match/venue-terms";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { getAgeBandLabel, getMatchPositionLabel, getSkillLevelLabel } from "@/lib/constants";
import { formatPhoneNumber } from "@/lib/contact";
import type { CreateMatchInput, Match, Profile, RequestRole } from "@/lib/types";
import { formatFee } from "@/lib/utils";

type Review = {
  pending: boolean;
  demo: boolean;
  onCancel: () => void;
} & (
  | { kind: "create"; onConfirm: () => void; editing?: boolean; match: CreateMatchInput; profile: Profile | null }
  | { kind: "join"; onConfirm: (role: RequestRole | null) => void; match: Match; profile: Profile }
);

export function MatchReviewSheet(props: Review) {
  const { match, profile, pending, demo, onCancel } = props;
  const creating = props.kind === "create";
  const attendee = props.kind === "join" ? props.profile : null;
  const [choice, setChoice] = useState<RequestRole | null>();
  const roles = assignedRoles(match);
  const options: (RequestRole | null)[] = [];
  if (props.kind === "join") {
    for (const role of roles.length ? roles : [null]) {
      if (hasRoleSpace(props.match, role)) options.push(role);
    }
    if (hasRoleSpace(props.match, "team")) options.push("team");
  }
  const selected = options.length === 1 ? options[0] :
    choice !== undefined && options.includes(choice) ? choice : undefined;
  const group = [match.total_slots > 0 && match.total_slots + "명", match.team_fee != null && "상대팀 1팀"].filter(Boolean);
  const describe = (role: RequestRole | null) => role === "team" ? "상대팀 대표" : role ? roleLabel(role) : "개인 용병";

  return (
    <Sheet open onOpenChange={(next) => { if (!next && !pending) onCancel(); }}>
      <SheetContent className={styles.review}>
        <header>
          <SheetTitle className="text-[23px] font-extrabold tracking-tight">
            {creating ? "모집 내용 확인" : "참여 내용 확인"}
          </SheetTitle>
          <SheetDescription className="mt-1 text-sm leading-5 text-muted">
            {demo
              ? "미리보기에서는 이 브라우저에만 기록돼요."
              : creating
                ? "경기 정보와 메모, 모집자 닉네임이 공개돼요."
                : "신청 결과는 내 활동에서 확인하세요."}
          </SheetDescription>
        </header>

        <section>
          <MatchSummary match={match} />
          <div className="mt-2">
            {!creating && options.length > 1 && (
              <fieldset className="my-4 flex flex-wrap gap-2">
                <legend className="mb-2 font-bold">어떤 자리로 신청하시나요?</legend>
                {options.map(role => (
                  <button key={role ?? "solo"} type="button" aria-pressed={selected === role} disabled={pending}
                    onClick={() => setChoice(role)}
                    className="min-h-11 rounded-full border border-border px-4 text-sm font-bold aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-white">
                    {describe(role)}
                  </button>
                ))}
              </fieldset>
            )}
            <dl className={styles.facts}>
              {creating ? (
                <div><dt>모집 인원</dt><dd>{group.join(" · ")} 모집</dd></div>
              ) : selected !== undefined && (
                <div><dt>참여 방식</dt><dd>{describe(selected)} 신청 · {selected === "team" ? "1팀" : "1명"}</dd></div>
              )}
              {creating && roles.length > 0 && (
                <div><dt>모집 포지션</dt><dd>{roles.map(role =>
                  roleLabel(role) + " " + match.position_slots?.[role] + "명").join(" · ")}</dd></div>
              )}
              {match.total_slots > 0 && (creating || (selected !== "team" && options.some(role => role !== "team"))) && (
                <div><dt>1인 참가비</dt><dd>{match.fee === 0 ? "무료" : formatFee(match.fee)}</dd></div>
              )}
              {match.team_fee != null && (creating || selected === "team" || (selected === undefined && options.includes("team"))) && (
                <div><dt>팀당 참가비</dt><dd>{match.team_fee === 0 ? "무료" : formatFee(match.team_fee)}</dd></div>
              )}
            </dl>
            {selected === "team" && <p className="mb-2 text-sm font-semibold">대표자 한 분이 상대팀 전체를 신청합니다.</p>}
            <VenueTerms match={match} />
          </div>
        </section>

        {attendee ? (
          <section className="border-t border-border pt-3">
            <h3 className="mb-1 text-lg font-extrabold tracking-tight">모집자에게 보이는 내 정보</h3>
            <dl className={styles.facts}>
              <div><dt>닉네임</dt><dd>{attendee.nickname}</dd></div>
              <div><dt>선수 정보</dt><dd>{getAgeBandLabel(attendee.age)} · {getSkillLevelLabel(attendee.skill_level)}</dd></div>
            </dl>
            <p className="mt-2 flex items-start gap-2 rounded-[14px] bg-surface-strong p-3 text-sm leading-5 text-muted">
              <Info aria-hidden className="mt-1 size-4 shrink-0" />
              모집자가 수락하면 참석이 확정됩니다. 확정 전에는 바로 철회할 수 있고, 이후에는 취소 승인이 필요해요.
              {(selected === "team" ? match.team_fee ?? 0 : match.fee) > 0 && " 참가비는 모집자와 직접 정산해 주세요."}
            </p>
          </section>
        ) : (
          <div className="space-y-2 text-sm leading-5">
            <p className="font-semibold">
              모집자 {profile?.nickname}{match.total_slots > 0 && !roles.length && " · " + (match.position_targets.map(getMatchPositionLabel).join(" · ") || "포지션 무관")}
            </p>
            {match.note && <p className="whitespace-pre-wrap text-muted">{match.note}</p>}
            <div className="border-t border-border pt-3">
              <p className="flex items-center gap-1.5 font-bold"><LockKeyhole aria-hidden className="size-4 shrink-0 text-accent" />참가 확정 후에만 공개되는 연락처</p>
              <p className="mt-1 text-[15px] font-medium [overflow-wrap:anywhere]">
                {match.contact_type === "phone" ? formatPhoneNumber(match.contact_link) : match.contact_link}
              </p>
            </div>
          </div>
        )}

        <div className={styles.reviewActions}>
          <Button type="button" size="lg" variant="secondary" className="px-1" disabled={pending} onClick={onCancel}>
            {creating ? "수정하기" : "취소"}
          </Button>
          <Button type="button" size="lg" className="px-1" disabled={pending || (!creating && selected === undefined)}
            onClick={() => {
              if (props.kind === "create") props.onConfirm();
              else if (selected !== undefined) props.onConfirm(selected);
            }}>
            {creating ? (pending ? "저장 중..." : props.editing ? "수정 내용 저장" : "모집 글 올리기") : (pending ? "요청 중..." : "참여 요청 보내기")}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
