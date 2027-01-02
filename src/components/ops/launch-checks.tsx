"use client";

import { type ReactNode, useActionState, useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw, ShieldCheck } from "lucide-react";
import { saveLaunchChecks } from "@/app/actions/launch-checks";
import { ExpandRow } from "@/components/beta/expand-row";
import { Button } from "@/components/ui/button";
import { shortDate } from "@/lib/beta-safety";
import type { LaunchReadiness } from "@/lib/launch-checks";

const manual = [
  ["account", "카카오 로그인과 운영자 화면", "카카오톡과 휴대폰 브라우저에서 로그인하고 운영자 도구가 열리는지 확인하세요."],
  ["game", "경기 등록·신청·확정·취소", "실제 경기를 등록하고 초대할 선수 한 명을 정하세요. 초대를 열기 전에 가상 경기에서 신청·확정·취소를 연습할 수 있어요."],
  ["contact", "연락처 공개 범위와 알림 수신", "경기 전 확정자만 연락처를 볼 수 있어요. 취소 승인 후에는 가려져요. 내 계정에서 푸시 테스트 후 휴대폰에 표시되는지도 확인하세요."],
  ["safety", "참가비·환불·현장 안전", "대관 내역, 참가비와 환불 기준, 현장 안전 수칙을 모집자와 확인하세요."],
] as const;

const automatic = [
  ["permissions", "비공개 정보 접근 권한"],
  ["capacity", "가입 회원과 초대 예약 정원"],
  ["metrics", "운영 지표 일치 여부"],
  ["staff", "인증된 운영자 계정"],
  ["incidents", "신고 보호 조치"],
  ["policy", "개인정보 처리방침과 문의처"],
  ["kakao", "카카오 로그인 설정"],
  ["budget", "무료 운영 설정"],
] as const;

const panel = "surface-card min-w-0 space-y-3 p-4 text-sm leading-6 sm:p-6";
const warning = "rounded-xl bg-[#fff3df] p-3 font-medium text-[#743607]";
const pauseWarning = "확인을 해제하고 저장하면 신규 초대가 중지돼요. 미사용 코드와 단톡방 링크는 만료되며 복구할 수 없어요.";

type Props = {
  readiness: LaunchReadiness | null;
  live: boolean;
  children?: ReactNode;
  demo?: boolean;
};

function ManualItems({ draft, disabled, onChange }: {
  draft?: LaunchReadiness["manual"];
  disabled: boolean;
  onChange?: (next: LaunchReadiness["manual"]) => void;
}) {
  const id = useId();
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-2">
      <legend className="sr-only">운영자 직접 확인</legend>
      {manual.map(([key, title, description]) => (
        <label key={key} className={`flex min-h-12 items-start gap-3 rounded-xl border p-3 ${disabled ? "cursor-default" : "cursor-pointer"} ${draft?.[key]
          ? "border-[#9ab2fe] bg-[#f4f7ff]" : "border-[#e0e5ef] bg-white"}`}>
          <input type="checkbox" name={key} checked={draft?.[key] ?? false} aria-label={title} aria-describedby={id + key}
            className="mt-0.5 size-5 shrink-0 accent-[#244ff1]" onChange={event => {
              if (draft) onChange?.({ ...draft, [key]: event.currentTarget.checked });
            }} />
          <span className="min-w-0">
            <span className="block text-[16px] font-bold">{title}</span>
            <span id={id + key} className="mt-1 block leading-5 text-[#556277]">{description}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

async function persist(previous: string, form: FormData) {
  try {
    return await saveLaunchChecks(previous, form);
  } catch {
    return "저장 여부를 확인할 수 없어요. 다시 점검해 주세요.";
  }
}

function Review({ readiness, live, children }: Props & { readiness: LaunchReadiness }) {
  const router = useRouter();
  const [refreshing, refresh] = useTransition();
  const [result, save, pending] = useActionState(persist, "");
  const [draft, setDraft] = useState(readiness.manual);
  const [submitted, setSubmitted] = useState(false);
  const saved = manual.filter(([key]) => readiness.manual[key]).length;
  const dirty = manual.some(([key]) => draft[key] !== readiness.manual[key]);
  const withdrawing = live && manual.some(([key]) => readiness.manual[key] && !draft[key]);
  const passed = automatic.filter(([key]) => readiness.automatic[key]).length;
  const blocked = passed !== automatic.length;
  const busy = pending || refreshing;

  return (
    <section id="launch-checks" className={panel} aria-label="출시 전 확인">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[19px] font-extrabold tracking-tight">출시 전 확인</h2>
        <span role="status" className="rounded-full bg-[#edf1ff] px-3 py-1 font-bold text-[#17389f] tabular-nums">
          저장 {saved} / {manual.length}
        </span>
      </div>
      <div className="flex items-start gap-1 rounded-xl bg-[#f4f6fa] px-3">
        <details className="min-w-0 flex-1" key={passed} open={blocked}>
          <ExpandRow icon={ShieldCheck}>
            <span className={blocked ? "text-[#923415]" : "text-[#1946cc]"}>
              자동 점검 {passed} / {automatic.length} · {blocked ? "초대 보류" : "통과"}
            </span>
          </ExpandRow>
          <dl className="divide-y divide-[#dce3ef]">
            {automatic.map(([key, label]) => (
              <div key={key} className="flex flex-wrap justify-between gap-x-2 py-1.5">
                <dt>{label}</dt>
                <dd className={readiness.automatic[key] ? "font-medium text-[#11634d]" : "font-bold text-[#923415]"}>
                  {readiness.automatic[key] ? "통과" : "확인 필요"}
                </dd>
              </div>
            ))}
          </dl>
          <p className="pb-3 pt-2 text-[#556277]">앱과 데이터베이스 설정을 점검해요. 외부 서비스의 실제 사용량과 청구액은 포함하지 않아요.</p>
        </details>
        <Button type="button" variant="ghost" size="icon" className="mt-0.5 shrink-0 text-[#244ff1]"
          aria-label="다시 점검" title="다시 점검" disabled={busy} onClick={() => {
            setSubmitted(false);
            refresh(() => router.refresh());
          }}>
          <RefreshCw size={18} aria-hidden className={refreshing ? "motion-safe:animate-spin" : ""} />
        </Button>
      </div>
      <p className="text-[#556277]">직접 확인한 항목만 선택하세요. 일부만 저장해도 돼요.</p>
      <form action={save} className="space-y-3" onSubmit={event => {
        if (busy || !dirty || (withdrawing && !window.confirm(pauseWarning + " 저장할까요?"))) {
          event.preventDefault();
          return;
        }
        setSubmitted(true);
      }}>
        <input type="hidden" name="checkForm" value="v1" />
        <ManualItems draft={draft} disabled={busy} onChange={next => {
          setDraft(next);
          setSubmitted(false);
        }} />
        {withdrawing && <p role="alert" className={warning}>{pauseWarning}</p>}
        {submitted && !pending && result && (
          <p role="alert" className={warning}>
            {result === "saved" ? "저장한 내용을 다시 불러오지 못했어요. 다시 점검해 주세요." : result}
          </p>
        )}
        <Button className="w-full" type="submit" disabled={busy || !dirty}>{pending ? "저장 중…" : "확인 내용 저장"}</Button>
        <p role="status" className={dirty ? "text-center font-bold text-[#923415]" : "text-center text-[#556277]"}>
          {refreshing ? "자동 점검 중…" : pending ? "변경 사항을 저장하고 있어요." : dirty ? "아직 저장하지 않은 변경 사항이 있어요." :
            readiness.checked_at && Number.isFinite(Date.parse(readiness.checked_at))
              ? `마지막 저장 · ${shortDate(readiness.checked_at)}` : "저장만으로는 신규 초대가 열리지 않아요."}
        </p>
      </form>
      {live && <p className="rounded-xl bg-[#f4f6fa] px-3 py-2 text-[#34466c]">
        혼자 운영 중이라면 <a href="#venue-checks" className="font-bold text-[#1946cc] underline">구장 예약 대조</a>에서 본인 경기도 직접 확인할 수 있어요. 대조 후 경기 화면에서 초대 링크를 한 명에게만 보내세요. 두 기기에서 신청·확정·취소 후 남은 자리, 연락처 표시와 알림을 함께 확인하세요.
      </p>}
      {!dirty && !busy && children}
    </section>
  );
}

export function LaunchChecks({ readiness, live, children, demo = false }: Props) {
  const router = useRouter();
  const [pending, refresh] = useTransition();
  if (demo) {
    return (
      <section id="launch-checks" className={panel} aria-label="출시 전 확인">
        <h2 className="text-[19px] font-extrabold tracking-tight">출시 전 확인</h2>
        <p className="text-[#556277]">데모에서는 직접 확인할 네 항목을 미리 볼 수 있어요. 점검과 저장은 운영 화면에서 가능해요.</p>
        <ManualItems disabled />
      </section>
    );
  }
  if (!readiness) {
    return (
      <section id="launch-checks" className={panel} aria-label="출시 전 확인">
        <h2 className="text-[19px] font-extrabold tracking-tight">출시 전 확인</h2>
        <p role="alert" className={warning}>점검 결과를 불러오지 못해 신규 초대를 보류해요. 다시 점검해 주세요.</p>
        <Button type="button" variant="secondary" className="w-full" disabled={pending} onClick={() => refresh(() => router.refresh())}>
          {pending ? "점검 중…" : "다시 점검"}
        </Button>
      </section>
    );
  }
  // Only a new server snapshot commits a draft. Never count an optimistic save.
  const version = manual.map(([key]) => Number(readiness.manual[key])).join("");
  return <Review key={`${readiness.checked_at}-${version}-${live}`} readiness={readiness} live={live}>{children}</Review>;
}
