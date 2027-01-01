"use client";

import Link from "next/link";
import { Ban, Flag } from "lucide-react";
import { ActionForm } from "@/components/beta/action-form";
import { ExpandRow } from "@/components/beta/expand-row";
import { Textarea } from "@/components/ui/textarea";
import { reports } from "@/lib/beta-safety";
import { useDemoApp } from "@/lib/demo-state/provider";
import { safetyTarget, type SafetyTarget } from "@/lib/safety-target";

export function DemoSafetyForms({ matchId, targetId }: { matchId: string; targetId: string }) {
  const { state, hydrated } = useDemoApp();
  if (!hydrated) return <p role="status">신고 대상을 확인하고 있어요.</p>;
  const game = state.matches.find(m => m.id === matchId);
  const person = state.profiles.find(p => p.id === targetId);
  const applied = state.participationRequests.some(row =>
    row.match_id === matchId && row.host_profile_id === state.currentProfileId && row.requester_profile_id === targetId,
  );
  const subject = game && person ? safetyTarget(state.currentProfileId, game, person, applied) : null;
  return <SafetyForms subject={subject} />;
}

function Subject({ subject }: { subject: SafetyTarget }) {
  return (
    <div className="rounded-xl bg-[#f4f6fa] px-3 py-3 text-sm leading-6 wrap-anywhere">
      <p className="font-bold">{subject.role} <bdi>{subject.nickname}</bdi></p>
      <p className="text-[#47566e]"><bdi>{subject.title}</bdi> · {subject.kickoff}</p>
    </div>
  );
}

export function SafetyForms({ subject }: { subject: SafetyTarget | null }) {
  if (!subject) {
    return (
      <section className="surface-card space-y-2 p-4 sm:p-6">
        <h2 className="text-lg font-bold">신고·차단 대상을 확인할 수 없어요</h2>
        <p className="text-sm leading-6 text-[#556277]">
          저장한 프로필로 로그인한 뒤 경기 상세나 내 활동에서 상대방을 다시 선택해 주세요.
        </p>
        <Link href="/activity" className="inline-flex min-h-11 items-center font-bold text-accent">내 활동 보기</Link>
      </section>
    );
  }
  const keys = (
    <>
      <input type="hidden" name="match" value={subject.matchId} />
      <input type="hidden" name="target" value={subject.targetId} />
    </>
  );
  return (
    <div key={subject.matchId + ":" + subject.targetId} className="min-w-0 space-y-4">
      <section className="surface-card min-w-0 space-y-4 p-4 sm:p-6">
        <h2 className="flex items-center gap-2 text-[19px] font-extrabold tracking-tight">
          <Flag aria-hidden size={20} className="shrink-0 text-[#244ff1]" />운영자에게 신고
        </h2>
        <Subject subject={subject} />
        <ActionForm label="신고 접수하기">
          {keys}
          <input type="hidden" name="action" value="report" />
          <label className="block space-y-2 font-bold">
            사유
            <select className="block min-h-12 w-full min-w-0 rounded-xl border border-[#d3dae6] bg-white px-3 text-base font-medium focus:border-[#244ff1]" name="kind" required defaultValue="">
              <option value="" disabled>사유를 선택하세요</option>
              {Object.entries(reports).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
            </select>
          </label>
          <label className="block space-y-2 font-bold">
            발생한 일
            <Textarea className="min-h-36" required minLength={2} maxLength={500} name="note"
              placeholder="언제 어떤 일이 있었는지 적어 주세요." aria-describedby="report-help" />
          </label>
          <p id="report-help" className="text-sm leading-6 text-[#556277]">
            이름, 연락처, 계좌번호, 링크를 제외하고 2~500자로 적어 주세요. 운영자가 확인한 뒤 처리 내역에 답변을 남겨요.
          </p>
        </ActionForm>
      </section>
      <details className="surface-card min-w-0 px-4 py-1.5 open:pb-5 sm:px-6">
        <ExpandRow icon={Ban}>상대방 차단</ExpandRow>
        <ActionForm label="차단하기" confirm={`${subject.nickname}님의 새 신청과 연락처 접근을 차단합니다.`}>
          {keys}
          <input type="hidden" name="action" value="block" />
          <Subject subject={subject} />
          <p className="text-sm leading-6 text-[#556277]">
            이미 전달된 연락처는 회수할 수 없어요. 확정된 자리는 내 활동에서 별도로 취소해 주세요.
          </p>
        </ActionForm>
      </details>
    </div>
  );
}
