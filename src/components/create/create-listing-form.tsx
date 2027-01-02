"use client";

import { signalLaunch } from "@/lib/launch-events";
import { unwrapAction } from "@/lib/errors";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import {
  ChevronRight,
  Check,
  LockKeyhole,
  Minus,
  Plus,
  MapPin,
  MessageCircleMore,
  Phone,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { listingTemplate, type ListingTemplate, type EditTarget } from "@/lib/listing-template";
import { createMatchAction, listingDraftsAction } from "@/app/actions/matches";
import { publicGroundStatus } from "@/lib/venue-identity";
import type { Venue } from "@/lib/favorite-venues";
import { VenueIdentity } from "@/components/match/venue-identity";
import { FavoriteVenue } from "@/components/maps/favorite-venue";
import { trackBeta } from "@/lib/beta-events";
import { FlashBanner } from "@/components/app/flash-banner";
import { PitchArt } from "@/components/match/pitch-art";
import styles from "@/components/match/match-layout.module.css";
import { SectionHeading, SectionNavigation, useActiveSection } from "@/components/create/section-navigation";
import { MatchReviewSheet } from "@/components/match/match-review-sheet";
import { Button, ChoiceButton } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import type { AppDataSource } from "@/lib/app-config";
import {
  DIRECT_CONTACT_OPTIONS,
  getContactFieldLabel,
  getContactFieldPlaceholder,
  getProfileContactValue,
  getProfileDefaultContactType,
  getContactError,
  normalizeContactValue,
} from "@/lib/contact";
import {
  getMatchPositionLabel,
  getMatchPositionOptions,
  getSkillLevelLabel,
  getSportLabel,
  SKILL_LEVELS,
  SPORT_OPTIONS,
} from "@/lib/constants";
import { getUserFacingErrorMessage, requiresProfileSetup } from "@/lib/errors";
import { ProfileLoadError } from "@/components/profile/profile-load-error";
import { useCurrentProfileState } from "@/lib/current-profile-context";
import { useDemoApp } from "@/lib/demo-state/provider";
import { KST_DAY_MS, kstDateId } from "@/lib/kst";
import { isSuwonPlace, MAX_NOTE_LENGTH, validateListing, validateListingStart, validateVenueTerms } from "@/lib/listing-validation";
import { formatMatchFormatLabel } from "@/lib/match-format";
import { containsContact } from "@/lib/public-text";
import { isProfileComplete } from "@/lib/profiles";
import {
  buildKoreaDateTime,
  cn,
  formatDurationMinutes,
  formatTimeOnly,
  formatTimeRange,
} from "@/lib/utils";
import type {
  CreateMatchInput,
  DirectContactType,
  FutsalFormatOption,
  MatchPosition,
  Profile,
  SkillLevel,
  SportType,
} from "@/lib/types";

const ProfileCompletionSheet = dynamic(
  () =>
    import("@/components/profile/profile-completion-sheet").then(
      (module) => module.ProfileCompletionSheet,
    ),
  { loading: () => null, ssr: false },
);

// Loading the listing form alone must not consume a map view.
const NaverPlacePicker = dynamic(
  () =>
    import("@/components/create/naver-place-picker").then(
      (module) => module.NaverPlacePicker,
    ),
  { loading: () => null, ssr: false },
);

const QUICK_DURATION_OPTIONS = [60, 120, 180] as const;
const DURATION_HOUR_OPTIONS = [0, 1, 2, 3, 4, 5] as const;
const DURATION_MINUTE_OPTIONS = [0, 30] as const;
const FUTSAL_FORMAT_OPTIONS: FutsalFormatOption[] = ["4vs4", "5vs5", "6vs6"];
const WHEEL_ITEM_HEIGHT = 44;
const DEFAULT_START_BUFFER_MINUTES = 30;
const FORM_PANEL_CLASS = "surface-card min-w-0 scroll-mt-20 space-y-5 rounded-[18px] p-4 sm:space-y-6 sm:p-6 min-[960px]:scroll-mt-3";
const FORM_LABEL_CLASS = "block text-[15px] font-bold text-[#101828]";
const MINUTE_MS = 60_000;
const scheduleDay = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", month: "long", day: "numeric", weekday: "short",
});

function inKorea(timestamp: number) {
  // Inputs expect the local date and time of the pitch, even on UTC devices.
  return { date: kstDateId(timestamp), time: formatTimeOnly(new Date(timestamp).toISOString()) };
}

function getDefaultSchedule(now: number) {
  const interval = 30 * MINUTE_MS;
  return inKorea(Math.ceil((now + DEFAULT_START_BUFFER_MINUTES * MINUTE_MS) / interval) * interval);
}

function splitDuration(durationMinutes: number) {
  return {
    hours: Math.floor(durationMinutes / 60),
    minutes: durationMinutes % 60,
  };
}

function snapDurationMinutes(minutes: number) {
  if (
    DURATION_MINUTE_OPTIONS.includes(
      minutes as (typeof DURATION_MINUTE_OPTIONS)[number],
    )
  ) {
    return minutes;
  }

  return DURATION_MINUTE_OPTIONS.reduce((closest, option) =>
    Math.abs(option - minutes) < Math.abs(closest - minutes) ? option : closest,
  );
}

function formatFeeLabel(value: number) {
  return `${value.toLocaleString("ko-KR")}원`;
}

function StepperField({
  label,
  value,
  onDecrease,
  onIncrease,
  atMin,
  atMax = false,
}: {
  label: string;
  value: string;
  onDecrease: () => void;
  onIncrease: () => void;
  atMin: boolean;
  atMax?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-1.5">
      <span className={FORM_LABEL_CLASS}>{label}</span>
      <div className="flex w-[min(100%,12rem)] min-w-0 items-center gap-[4px] rounded-2xl bg-[#f4f6fa] p-[4px]">
        <button
          type="button"
          aria-label={label + " 줄이기"}
          onClick={onDecrease}
          disabled={atMin}
          className="grid size-[44px] shrink-0 place-items-center rounded-xl border border-[#dce2ec] bg-white disabled:opacity-40"
        >
          <Minus aria-hidden="true" className="h-4 w-4" />
        </button>
        <output aria-label={label} className="min-w-0 flex-1 text-center font-bold wrap-anywhere tabular-nums">
          {value}
        </output>
        <button
          type="button"
          aria-label={label + " 늘리기"}
          onClick={onIncrease}
          disabled={atMax}
          className="grid size-[44px] shrink-0 place-items-center rounded-xl bg-[#244ff1] text-white disabled:opacity-40"
        >
          <Plus aria-hidden="true" className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

function DurationWheelColumn({
  label,
  options,
  value,
  onChange,
  formatValue,
}: {
  label: string;
  options: readonly number[];
  value: number;
  onChange: (value: number) => void;
  formatValue: (value: number) => string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const scrollTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const container = containerRef.current;

    if (!container) {
      return;
    }

    const selectedIndex = options.indexOf(value);

    if (selectedIndex === -1) {
      return;
    }

    container.scrollTo({
      top: selectedIndex * WHEEL_ITEM_HEIGHT,
      behavior: "auto",
    });
  }, [options, value]);

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current) {
        window.clearTimeout(scrollTimerRef.current);
      }
    };
  }, []);

  function commitScrollSelection() {
    const container = containerRef.current;

    if (!container) {
      return;
    }

    const index = Math.max(
      0,
      Math.min(
        options.length - 1,
        Math.round(container.scrollTop / WHEEL_ITEM_HEIGHT),
      ),
    );
    const nextValue = options[index];

    container.scrollTo({
      top: index * WHEEL_ITEM_HEIGHT,
      behavior: "smooth",
    });

    if (nextValue !== value) {
      onChange(nextValue);
    }
  }

  return (
    <div className="relative flex-1">
      <p className="mb-2 text-center text-sm font-bold text-[#556277]">
        {label}
      </p>
      <div
        ref={containerRef}
        className="no-scrollbar h-[132px] overflow-y-auto overscroll-contain py-[44px] [scroll-snap-type:y_mandatory]"
        onScroll={() => {
          if (scrollTimerRef.current) {
            window.clearTimeout(scrollTimerRef.current);
          }

          scrollTimerRef.current = window.setTimeout(commitScrollSelection, 90);
        }}
      >
        {options.map((option) => {
          const active = option === value;

          return (
            <button
              key={option}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(option)}
              className={`flex h-[44px] w-full snap-center rounded-xl items-center justify-center text-center text-[1rem] font-bold transition ${
                active ? "bg-[#244ff1] text-white" : "text-[#556277]"
              }`}
            >
              {formatValue(option)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function CreateListingFormBody({
  template,
  editing,
  currentProfile,
  onCreateListing,
  profileCompletionEnabled = false,
}: {
  currentProfile?: Profile | null;
  template?: ListingTemplate;
  editing?: boolean;
  onCreateListing: (input: CreateMatchInput) => Promise<{ id: string }>;
  profileCompletionEnabled?: boolean;
}) {
  const router = useRouter();
  const current = useActiveSection();
  const [clock, setClock] = useState<number | null>(null);
  const [completedProfile, setCompletedProfile] = useState<Profile | null>(null);
  const resolvedProfile = completedProfile ?? currentProfile ?? null;
  const original = editing && template ? inKorea(Date.parse(template.start)) : null;
  const [sport, setSport] = useState<SportType>(template?.sport ?? "futsal");
  const [neededCount, setNeededCount] = useState(template?.slots ?? 1);
  const [date, setDate] = useState(original?.date ?? "");
  const [time, setTime] = useState(original?.time ?? "");
  const [durationMinutes, setDurationMinutes] = useState(template?.duration ?? 120);
  const [isCustomDuration, setIsCustomDuration] = useState(!QUICK_DURATION_OPTIONS.some(v => v === durationMinutes));
  const [durationPickerOpen, setDurationPickerOpen] = useState(false);
  const [durationPickerHours, setDurationPickerHours] = useState(2);
  const [durationPickerMinutes, setDurationPickerMinutes] = useState(0);
  const [futsalFormat, setFutsalFormat] = useState<FutsalFormatOption>(template?.format ?? "5vs5");
  const [positionTargets, setPositionTargets] = useState<MatchPosition[]>(template?.positions ?? []);
  const [selectedPlace, setSelectedPlace] = useState<Venue | null>(template?.place ?? null);
  const [isPlacePickerOpen, setIsPlacePickerOpen] = useState(false);
  const [fee, setFee] = useState(template?.fee ?? 10000);
  const [level, setLevel] = useState<SkillLevel>(template?.level ?? "mid");
  const [setting, setSetting] = useState<CreateMatchInput["setting"]>(template?.setting);
  const [inclusions, setInclusions] = useState(template?.inclusions ?? "대관료");
  const [rules, setRules] = useState(template?.rules ?? "구장에 맞는 신발을 착용하고 위험한 태클은 삼가 주세요.");
  const [policy, setPolicy] = useState(template?.policy ?? "취소는 경기 시작 전에 요청해 주세요. 우천 등으로 경기가 취소되면 참가비를 받지 않아요.");
  const [confirmedSlot, setConfirmedSlot] = useState("");
  const settingPanel = useRef<HTMLFieldSetElement>(null);
  const booking = useRef<HTMLInputElement>(null);
  const started = useRef(false);
  useEffect(() => {
    if (profileCompletionEnabled && !started.current) {
      started.current = true;
      trackBeta("create_start");
    }
  }, [profileCompletionEnabled]);
  const [chosenContact, setChosenContact] = useState<DirectContactType | null>(null);
  const [contactDrafts, setContactDrafts] = useState<Partial<Record<DirectContactType, string>>>({});
  const contactType = chosenContact ?? getProfileDefaultContactType(resolvedProfile);
  const contactValue = contactDrafts[contactType] ?? getProfileContactValue(resolvedProfile, contactType);
  const [note, setNote] = useState(template?.note ?? "");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [createdId, setCreatedId] = useState<string>();
  const [profileSheetOpen, setProfileSheetOpen] = useState(false);
  const [review, setReview] = useState<CreateMatchInput | null>(null);
  const submitLockRef = useRef(false);
  const summary = useRef<HTMLElement>(null);
  const redirectTimerRef = useRef<number | null>(null);
  const earliest = clock == null ? null : inKorea(clock + MINUTE_MS);
  const lastDate = clock == null ? undefined : kstDateId(clock + 6 * KST_DAY_MS);
  const minimumTime = date === earliest?.date ? earliest.time : undefined;
  const start = date && time ? buildKoreaDateTime(date, time) : null;
  const validStart = start && Number.isFinite(Date.parse(start)) ? start : null;
  const slot = selectedPlace && validStart
    ? JSON.stringify([selectedPlace.name, selectedPlace.address, selectedPlace.lat, selectedPlace.lng, validStart, durationMinutes])
    : "";
  const venueConfirmed = Boolean(slot && confirmedSlot === slot);
  const placeButton = useRef<HTMLButtonElement>(null);
  const dateInput = useRef<HTMLInputElement>(null);
  const timeInput = useRef<HTMLInputElement>(null);
  const contactPanel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // A statically rendered route cannot know the user's actual opening time.
    const updateClock = () => setClock(Date.now());
    const frame = window.requestAnimationFrame(() => {
      const now = Date.now();
      const next = getDefaultSchedule(now);
      setClock(now);
      if (template && !editing) return;
      setDate((current) => current || next.date);
      setTime((current) => current || next.time);
    });
    const timer = window.setInterval(updateClock, MINUTE_MS);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearInterval(timer);
    };
  }, [editing, template]);

  function openDurationPicker() {
    const { hours, minutes } = splitDuration(durationMinutes);
    setDurationPickerHours(hours);
    setDurationPickerMinutes(snapDurationMinutes(minutes));
    setDurationPickerOpen(true);
  }

  function chooseSport(next: SportType) {
    if (next === "futsal") {
      setPositionTargets((current) => current.filter((position) => position === "goalkeeper"));
    }
    setSport(next);
  }

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current) {
        window.clearTimeout(redirectTimerRef.current);
      }
    };
  }, []);

  function applyQuickDuration(
    duration: (typeof QUICK_DURATION_OPTIONS)[number],
  ) {
    setDurationMinutes(duration);
    setIsCustomDuration(false);
  }

  function applyCustomDuration() {
    const nextDuration = durationPickerHours * 60 + durationPickerMinutes;

    if (nextDuration <= 0) {
      return;
    }

    setDurationMinutes(nextDuration);
    setIsCustomDuration(
      !QUICK_DURATION_OPTIONS.includes(
        nextDuration as (typeof QUICK_DURATION_OPTIONS)[number],
      ),
    );
    setDurationPickerOpen(false);
  }

  function adjustFee(delta: number) {
    setFee((currentFee) => Math.max(0, currentFee + delta));
  }

  function editContact(value: string) {
    setChosenContact(contactType);
    setContactDrafts((drafts) => ({ ...drafts, [contactType]: value }));
  }

  function togglePositionTarget(position: MatchPosition) {
    setPositionTargets((current) => {
      if (sport === "futsal") {
        return current.includes("goalkeeper") ? [] : ["goalkeeper"];
      }

      return current.includes(position)
        ? current.filter((item) => item !== position)
        : [...current, position];
    });
  }

  function reviewListing(profile = resolvedProfile) {
    if (submitLockRef.current) return;

    setError("");
    if (!validStart) {
      setError("경기 날짜와 시작 시간을 선택해 주세요.");
      (date ? timeInput : dateInput).current?.focus();
      return;
    }

    const scheduleError = validateListingStart(validStart);
    if (scheduleError) {
      setError(scheduleError);
      (date === earliest?.date ? timeInput : dateInput).current?.focus();
      return;
    }

    if (!selectedPlace || !isSuwonPlace(selectedPlace)) {
      placeButton.current?.focus();
      setError(selectedPlace ? "현재는 수원 지역 경기만 등록할 수 있어요." : "경기장을 먼저 선택해 주세요.");
      return;
    }

    if (!setting) {
      settingPanel.current?.querySelector("button")?.focus();
      setError("경기장이 실내인지 실외인지 선택해 주세요.");
      return;
    }
    if (!venueConfirmed) {
      booking.current?.focus();
      setError("선택한 장소와 시간에 구장 예약이 확정됐는지 확인해 주세요.");
      return;
    }
    if ((fee > 0 && !inclusions.trim()) || !rules.trim()) {
      setError("참가비 포함 항목과 구장 이용 수칙을 확인해 주세요.");
      return;
    }
    const contactError = getContactError(contactType, contactValue);
    if (contactError) {
      contactPanel.current?.querySelector("input")?.focus();
      setError(contactError);
      return;
    }

    const draft: CreateMatchInput = {
      sport_type: sport,
      futsal_format: sport === "futsal" ? futsalFormat : null,
      mode: "solo",
      listing_type: "mercenary",
      title: selectedPlace.name,
      region_slug: "suwon",
      address: selectedPlace.address,
      lat: selectedPlace.lat,
      lng: selectedPlace.lng,
      start_at: validStart,
      duration_minutes: durationMinutes,
      fee,
      total_slots: neededCount,
      remaining_slots: neededCount,
      min_group_size: 1,
      max_group_size: 1,
      skill_level: level,
      setting,
      settlement: "onsite",
      venue_confirmed: venueConfirmed,
      venue_rules: `참가비 포함 항목 · ${fee > 0 ? inclusions.trim() : "무료"}\n구장 이용 · ${rules.trim()}`,
      cancel_policy: policy.trim(),
      position_targets: positionTargets,
      contact_type: contactType,
      contact_link: normalizeContactValue(contactType, contactValue),
      note: note.trim(),
    };
    const validationError = validateVenueTerms(draft) ?? validateListing(draft);
    if (validationError) {
      setError(validationError);
      return;
    }
    if (profileCompletionEnabled && !isProfileComplete(profile)) {
      setProfileSheetOpen(true);
      return;
    }

    setReview(draft);
  }

  async function submitListing() {
    if (!review || submitLockRef.current) return;
    if (!navigator.onLine) {
      setReview(null);
      setError("오프라인이에요. 연결되면 내용을 다시 확인하고 저장해 주세요.");
      return;
    }
    // Revalidate the reviewed snapshot in case the start time passed with the sheet open.
    const validationError = validateVenueTerms(review) ?? validateListing(review);
    if (validationError) {
      setReview(null);
      setError(validationError);
      return;
    }

    submitLockRef.current = true;
    setIsSubmitting(true);
    try {
      const createdMatch = await onCreateListing(review);
      setReview(null);
      setCreatedId(createdMatch.id);
      redirectTimerRef.current = window.setTimeout(() => {
        router.replace(`/activity?tab=listings&highlight=${createdMatch.id}`);
      }, 900);
    } catch (createError) {
      signalLaunch("publish_error");
      setReview(null);
      if (profileCompletionEnabled && requiresProfileSetup(createError)) {
        setProfileSheetOpen(true);
      } else {
        setError(getUserFacingErrorMessage(createError, "저장 결과를 확인할 수 없어요. 내 활동에서 먼저 확인한 뒤 다시 시도해 주세요."));
      }
      submitLockRef.current = false;
      setIsSubmitting(false);
    }
  }

  const scheduleReady = Boolean(validStart && clock && !validateListingStart(validStart, clock));
  const placeReady = selectedPlace && isSuwonPlace(selectedPlace) &&
    selectedPlace.name.length <= 120 && !containsContact(selectedPlace.name) && !containsContact(selectedPlace.address);
  const rulesReady = (!fee || (inclusions.trim() && !containsContact(inclusions))) &&
    rules.trim() && policy.trim() && !containsContact(rules) && !containsContact(policy);
  const contactReady = !getContactError(contactType, contactValue);
  const complete = [
    Boolean(scheduleReady && placeReady && setting && venueConfirmed),
    Boolean(sport && level && neededCount),
    Boolean(rulesReady),
    contactReady && !containsContact(note),
  ];
  const missing = !scheduleReady ? "날짜와 시작 시간을 확인해 주세요" :
    !placeReady ? "경기장을 선택해 주세요" :
    !setting ? "실내 또는 실외를 선택해 주세요" :
    !venueConfirmed ? "구장 예약을 확인해 주세요" :
    !rulesReady ? "비용과 이용 조건을 확인해 주세요" :
    !contactReady ? "연락처를 확인해 주세요" :
    containsContact(note) ? "메모에서 연락처를 지워 주세요" : null;
  const missingSection = !complete[0] ? "schedule" : !complete[2] ? "terms" : "contact";

  return (
    <div className="text-[#101828]" onChange={() => setError("")}>
      <p className="mt-1 mb-1.5 text-sm leading-5 text-[#556277] min-[960px]:mb-5">
        {profileCompletionEnabled
          ? "오늘부터 7일 안에 열리는 수원 경기만 올릴 수 있어요. 신청은 한 명씩 받아요."
          : "미리보기용 모집이에요. 실제 연락처는 입력하지 마세요."}
      </p>
      {template && <p className="mb-3 rounded-xl bg-[#e8efff] p-3 text-sm leading-6 text-[#1d3fad]">
        <strong className="block">{editing ? "모집 글 수정" : "지난 모집 조건을 불러왔어요"}</strong>
        {editing ? "신청이 한 건이라도 접수되면 수정할 수 없어요. 수정 후에는 운영자의 대조를 다시 받아야 해요." : "새 일정을 입력하세요. 이전 연락처, 메모와 신청 명단은 복사하지 않아요."}
        {" "}구장, 비용, 모집 인원, 취소 규칙과 내 연락처를 확인하세요.
      </p>}
      <SectionNavigation current={current} complete={complete} />
      <div className={styles.layout}>
        <div className="min-w-0 space-y-4" onFocusCapture={(event) => {
          const field = event.target;
          if (window.matchMedia("(min-width: 960px)").matches || field.tagName === "SECTION") return;
          // Native Tab scrolling can leave a field behind the fixed review bar.
          requestAnimationFrame(() => {
            if (!summary.current || document.activeElement !== field || !field.matches(":focus-visible")) return;
            const rect = field.getBoundingClientRect();
            const bottom = summary.current.getBoundingClientRect().top - 10;
            const top = document.querySelector('nav[aria-label="모집 항목 바로가기"]')?.getBoundingClientRect().bottom ?? 0;
            if (rect.top < top + 10) window.scrollBy(0, rect.top - top - 10);
            else if (rect.bottom > bottom) window.scrollBy(0, Math.min(rect.top - top - 10, rect.bottom - bottom));
          });
        }}>
          <section id="schedule" aria-labelledby="schedule-title" tabIndex={-1} className={FORM_PANEL_CLASS}>
            <SectionHeading index={0} />
            <div className="grid grid-cols-1 gap-3 min-[370px]:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
              <label className="min-w-0 space-y-2">
                <span className={FORM_LABEL_CLASS}>경기 날짜</span>
                <input
                  ref={dateInput}
                  type="date"
                  value={date}
                  onChange={(event) => setDate(event.target.value)}
                  min={earliest?.date}
                  max={lastDate}
                  aria-label="경기 날짜 선택"
                  className="h-12 w-full min-w-0 scroll-my-40 rounded-xl border border-[#ccd4e2] bg-white px-2 text-base font-semibold"
                />
              </label>
              <label className="min-w-0 space-y-2">
                <span className={FORM_LABEL_CLASS}>시작 시간</span>
                <input
                  ref={timeInput}
                  type="time"
                  value={time}
                  onChange={(event) => setTime(event.target.value)}
                  min={minimumTime}
                  aria-label="경기 시작 시간 선택"
                  className="h-12 w-full min-w-0 scroll-my-40 rounded-xl border border-[#ccd4e2] bg-white px-2 text-base font-semibold"
                />
              </label>
            </div>
            <fieldset>
              <legend className="mb-2 text-sm font-bold">경기 시간</legend>
              <div className="grid grid-cols-2 gap-1.5 min-[360px]:grid-cols-[repeat(3,minmax(0,1fr))_minmax(0,1.35fr)]">
                {QUICK_DURATION_OPTIONS.map((option) => (
                  <ChoiceButton
                    key={option}
                    selected={durationMinutes === option && !isCustomDuration}
                    onClick={() => applyQuickDuration(option)}
                    className="px-0.5 text-sm"
                  >
                    {formatDurationMinutes(option)}
                  </ChoiceButton>
                ))}
                <ChoiceButton
                  selected={isCustomDuration}
                  onClick={openDurationPicker}
                  aria-haspopup="dialog"
                  className="px-0.5 text-sm"
                >
                  {isCustomDuration ? formatDurationMinutes(durationMinutes) : "직접입력"}
                </ChoiceButton>
              </div>
              {validStart ? (
                <p className="mt-2 text-sm font-semibold tabular-nums text-[#244ff1]">
                  {scheduleDay.format(new Date(validStart))} · {formatTimeRange(validStart, durationMinutes)}
                </p>
              ) : null}
            </fieldset>
            <div className="space-y-2">
              <span className={FORM_LABEL_CLASS}>경기장</span>
              <button
                ref={placeButton}
                type="button"
                onClick={() => setIsPlacePickerOpen(true)}
                aria-haspopup="dialog"
                className={cn("flex min-h-14 w-full scroll-my-40 items-center gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors hover:bg-[#edf1ff]",
                  selectedPlace ? "border-[#b9c9fc]" : "border-dashed border-[#93aaf9] bg-[#f3f6ff] text-[#2047d8]")}
              >
                <MapPin aria-hidden="true" className="size-5 shrink-0 text-[#244ff1]" />
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  <span className="block font-semibold">{selectedPlace?.name ?? "지도에서 경기장 찾기"}</span>
                  {selectedPlace ? <span className="block text-sm text-[#556277]">{selectedPlace.address}</span> : null}
                </span>
                <ChevronRight aria-hidden="true" className="h-5 w-5 shrink-0" />
              </button>
              {selectedPlace && (
                <FavoriteVenue venue={selectedPlace} profileId={resolvedProfile?.id ?? null} />
              )}
            </div>
            {selectedPlace && <VenueIdentity venue={selectedPlace} canSearch={profileCompletionEnabled} />}
            <fieldset ref={settingPanel}>
              <legend className="mb-2 text-sm font-bold">구장 환경</legend>
              <div className="grid grid-cols-2 gap-2">
                <ChoiceButton selected={setting === "indoor"} onClick={() => { setSetting("indoor"); setError(""); }}>실내</ChoiceButton>
                <ChoiceButton selected={setting === "outdoor"} onClick={() => { setSetting("outdoor"); setError(""); }}>실외</ChoiceButton>
              </div>
            </fieldset>
            <label className={cn("flex min-h-12 items-center gap-3 rounded-xl px-3.5 py-3 text-[15px] font-semibold",
              venueConfirmed ? "bg-[#eaf0ff] text-[#1b40cc]" : "bg-[#f4f6fa]", slot ? "cursor-pointer" : "text-[#556277]")}>
              <input type="checkbox" className="size-5 shrink-0 scroll-my-40 accent-[#244ff1]"
                ref={booking} checked={venueConfirmed} disabled={!slot}
                onChange={(event) => setConfirmedSlot(event.target.checked ? slot : "")} />
              <span>구장 예약을 확인했습니다
                {profileCompletionEnabled && selectedPlace && publicGroundStatus(selectedPlace) !== "match" &&
                  <span className="mt-1 block text-sm font-normal">예약 내역의 구장명과 주소, 지도 위치를 모두 직접 대조했습니다.</span>}
              </span>
            </label>
          </section>

          <section id="players" aria-labelledby="players-title" tabIndex={-1} className={FORM_PANEL_CLASS}>
            <SectionHeading index={1} />
            <fieldset>
              <legend className="mb-2 text-sm font-bold">종목</legend>
              <div className="grid grid-cols-2 gap-2">
                {SPORT_OPTIONS.map((option) => (
                  <ChoiceButton
                    key={option.value}
                    selected={sport === option.value}
                    onClick={() => chooseSport(option.value)}
                  >
                    {option.label}
                  </ChoiceButton>
                ))}
              </div>
            </fieldset>
            {sport === "futsal" ? (
              <fieldset>
                <legend className="mb-2 text-sm font-bold">경기 방식</legend>
                <div className="grid grid-cols-3 gap-2">
                  {FUTSAL_FORMAT_OPTIONS.map((option) => (
                    <ChoiceButton
                      key={option}
                      selected={futsalFormat === option}
                      onClick={() => setFutsalFormat(option)}
                    >
                      {formatMatchFormatLabel(option)}
                    </ChoiceButton>
                  ))}
                </div>
              </fieldset>
            ) : null}

            <div className="space-y-2.5 border-y border-[#e4e8f0] py-3">
              <StepperField
                label="모집 인원"
                value={`${neededCount}명`}
                onDecrease={() => setNeededCount((count) => Math.max(1, count - 1))}
                onIncrease={() => setNeededCount((count) => Math.min(9, count + 1))}
                atMin={neededCount <= 1}
                atMax={neededCount >= 9}
              />
            </div>

            <fieldset>
              <legend className="mb-2 text-sm font-bold">경기 난이도</legend>
              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,3.5rem),1fr))] gap-[5px]">
                {SKILL_LEVELS.map((value) => (
                  <ChoiceButton key={value} selected={level === value} onClick={() => setLevel(value)}>
                    {getSkillLevelLabel(value)}
                  </ChoiceButton>
                ))}
              </div>
              <p className="mt-2 text-sm text-[#556277]">경기 전체의 평균 실력을 골라 주세요.</p>
            </fieldset>
            <fieldset>
              <legend className="mb-2 text-sm font-bold">모집 포지션</legend>
              <div className={cn("grid gap-1.5", sport === "futsal" ? "grid-cols-2" : "grid-cols-2 min-[420px]:grid-cols-4")}>
                {sport === "futsal" ? (
                  <ChoiceButton selected={positionTargets.length === 0} onClick={() => setPositionTargets([])}>
                    포지션 무관
                  </ChoiceButton>
                ) : null}
                {getMatchPositionOptions(sport).map((option) => (
                  <ChoiceButton
                    key={option.value}
                    selected={positionTargets.includes(option.value)}
                    onClick={() => togglePositionTarget(option.value)}
                  >
                    {getMatchPositionLabel(option.value)}
                  </ChoiceButton>
                ))}
              </div>
              {sport === "soccer" ? (
                <p className="mt-2 break-keep text-sm text-[#556277]">
                  여러 개를 고를 수 있어요. 선택하지 않으면 포지션 무관으로 등록돼요.
                </p>
              ) : null}
            </fieldset>
          </section>

          <section id="terms" aria-labelledby="terms-title" tabIndex={-1} className={FORM_PANEL_CLASS}>
            <SectionHeading index={2} />
            <div className="border-b border-[#e4e8f0] pb-4">
              <StepperField
                label="1인 참가비"
                value={fee === 0 ? "무료" : formatFeeLabel(fee)}
                onDecrease={() => adjustFee(-1000)}
                onIncrease={() => adjustFee(1000)}
                atMin={fee === 0}
              />
            </div>
            {fee > 0 ? (
              <>
                <div className="rounded-xl bg-[#eef3ff] px-4 py-3 text-sm leading-6 text-[#34466c]">
                  <strong className="block text-[#173dbe]">현장 정산</strong>
                  경기장에서 참가비를 직접 정산해 주세요. 풋링크에서는 선입금을 받지 않아요.
                </div>
                <label className="block space-y-2">
                  <span className={FORM_LABEL_CLASS}>참가비 포함 항목</span>
                  <Input value={inclusions} maxLength={50} onChange={(event) => setInclusions(event.target.value)} />
                </label>
              </>
            ) : (
              <p className="text-sm text-[#556277]">무료 경기로 게시돼요.</p>
            )}
            <label className="block space-y-2">
              <span className={FORM_LABEL_CLASS}>구장 이용 및 안전 수칙</span>
              <Textarea className="min-h-20" rows={2} value={rules} maxLength={120}
                onChange={(event) => setRules(event.target.value)} />
            </label>
            <label className="block space-y-2">
              <span className={FORM_LABEL_CLASS}>우천·취소 시 연락과 환불 기준</span>
              <Textarea className="min-h-24" rows={3} value={policy} maxLength={200}
                onChange={(event) => setPolicy(event.target.value)} />
              <span className="block text-sm leading-5 text-[#556277]">
                공개되는 내용이에요. 구장 규정에 맞게 수정하고 연락처와 계좌번호는 빼 주세요.
              </span>
            </label>
          </section>

          <section id="contact" aria-labelledby="contact-title" tabIndex={-1} className={FORM_PANEL_CLASS}>
            <SectionHeading index={3} />
            <fieldset>
              <legend className="mb-2 text-sm font-bold">연락 방식</legend>
              <div className="grid grid-cols-2 gap-2">
                {DIRECT_CONTACT_OPTIONS.map((option) => (
                  <ChoiceButton
                    key={option.value}
                    selected={contactType === option.value}
                    onClick={() => setChosenContact(option.value)}
                  >
                    {option.label}
                  </ChoiceButton>
                ))}
              </div>
              <div className="relative mt-3" ref={contactPanel}>
                {contactType === "phone" ? (
                  <Phone aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2" />
                ) : (
                  <MessageCircleMore aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2" />
                )}
                <Input
                  aria-label={getContactFieldLabel(contactType)}
                  value={contactValue}
                  onChange={(event) => editContact(event.target.value)}
                  placeholder={getContactFieldPlaceholder(contactType)}
                  inputMode={contactType === "phone" ? "tel" : "url"}
                  autoCapitalize="none"
                  spellCheck={false}
                  className="scroll-my-40 pl-10"
                />
              </div>
              <p className="mt-2 flex items-start gap-1.5 text-sm leading-5 text-[#556277]">
                <LockKeyhole aria-hidden className="mt-0.5 size-4 shrink-0" />참가가 확정된 선수에게만 경기 시작 전까지 연락처가 보여요.
              </p>
            </fieldset>

            <label className="block space-y-2">
              <span className={FORM_LABEL_CLASS}>메모 <span className="font-medium text-[#556277]">선택</span></span>
              <Textarea
                value={note}
                maxLength={MAX_NOTE_LENGTH}
                onChange={(event) => setNote(event.target.value)}
                placeholder="검정 상의를 입고 경기 시작 10분 전에 와 주세요."
                className="min-h-24 scroll-my-40"
              />
              <span className="flex items-start justify-between gap-2 text-sm leading-5 text-[#556277]">
                공개 메모에는 연락처를 적지 마세요.
                <span className="shrink-0 text-[13px] tabular-nums">{note.length} / {MAX_NOTE_LENGTH}</span>
              </span>
            </label>
          </section>
        </div>
        <aside ref={summary} className={styles.dock} aria-label="모집 요약">
          <div className={cn(styles.ink, "mb-3 hidden rounded-xl p-4 min-[960px]:block")}>
            <PitchArt />
            <div className="relative">
              <p className="text-[13px] font-bold text-[#c4fa35]">
                {[getSportLabel(sport), sport === "futsal" && futsalFormat, getSkillLevelLabel(level)].filter(Boolean).join(" · ")}
              </p>
              <p className="mt-2 line-clamp-2 text-xl font-extrabold tracking-tight wrap-anywhere">
                {selectedPlace?.name || "경기장 미선택"}
              </p>
              {validStart && (
                <p className="mt-3 text-sm leading-5 font-medium tabular-nums">
                  {scheduleDay.format(new Date(validStart))}<br />{formatTimeRange(validStart, durationMinutes)}
                </p>
              )}
            </div>
          </div>
          <SectionNavigation current={current} complete={complete} desktop />
          <p className="mb-4 hidden items-center justify-between font-bold min-[960px]:flex">
            <span>{neededCount}명 모집</span>
            <span className="text-xl font-extrabold tabular-nums">{fee ? formatFeeLabel(fee) : "무료"}</span>
          </p>
          <div className={cn(styles.submit, "space-y-2")}>
            {!error && !createdId && !isSubmitting && clock != null && (
              missing ? (
                <a href={"#" + missingSection} className="flex min-h-7 items-center justify-center gap-1 text-[13px] font-semibold text-[#556277] hover:text-[#244ff1]">
                  {missing}<ChevronRight aria-hidden className="size-3.5" />
                </a>
              ) : (
                <p className="flex min-h-7 items-center justify-center gap-1.5 text-[13px] font-semibold text-[#244ff1]">
                  <Check aria-hidden className="size-4" />게시 전 내용을 한 번 더 확인할 수 있어요.
                </p>
              )
            )}
            {error ? (
              <p role="alert" className="rounded-xl bg-[#fff0e9] px-3 py-2 text-sm font-semibold text-[#923415]">
                {error}
              </p>
            ) : null}
            <FlashBanner key={createdId ?? "create-flash"} flash={createdId ? (editing ? "saved" : "created") : undefined} placement="cta" durationMs={2800} />
            <Button
              className="w-full gap-[6px] px-[10px]"
              size="lg"
              type="button"
              disabled={isSubmitting}
              aria-haspopup="dialog"
              onClick={() => reviewListing()}
            >
              <span>{createdId ? "저장 완료" : isSubmitting ? "저장 중..." : editing ? "수정 내용 확인" : "용병 모집하기"}</span>
              <ChevronRight aria-hidden="true" className="size-[20px]" />
            </Button>
          </div>
        </aside>
      </div>

      {review && (
        <MatchReviewSheet
          kind="create"
          editing={editing}
          match={review}
          profile={resolvedProfile}
          demo={!profileCompletionEnabled}
          pending={isSubmitting}
          onCancel={() => setReview(null)}
          onConfirm={submitListing}
        />
      )}

      {isPlacePickerOpen ? (
        <NaverPlacePicker
          initialVenue={selectedPlace}
          profileId={resolvedProfile?.id ?? null}
          onOpenChange={setIsPlacePickerOpen}
          onSelectPlace={(place) => {
            setSelectedPlace(place);
            setError("");
          }}
        />
      ) : null}

      <Sheet open={durationPickerOpen} onOpenChange={setDurationPickerOpen}>
        <SheetContent>
          <div className="space-y-5">
            <div>
              <SheetTitle className="text-[1.35rem] font-bold tracking-[-0.04em] text-[#101828]">
                경기 시간을 직접 고르세요
              </SheetTitle>
              <SheetDescription className="mt-2 text-sm leading-6 text-[#556277]">
                시간과 분을 선택하면 종료 시각을 확인할 수 있어요.
              </SheetDescription>
            </div>

            <div className="rounded-xl bg-[#f4f6fa] p-4">
              <div className="flex gap-3">
                <DurationWheelColumn
                  label="시간"
                  options={DURATION_HOUR_OPTIONS}
                  value={durationPickerHours}
                  onChange={setDurationPickerHours}
                  formatValue={(value) => `${value}시간`}
                />
                <DurationWheelColumn
                  label="분"
                  options={DURATION_MINUTE_OPTIONS}
                  value={durationPickerMinutes}
                  onChange={setDurationPickerMinutes}
                  formatValue={(value) => `${String(value).padStart(2, "0")}분`}
                />
              </div>
            </div>

            <div className="rounded-xl bg-[#edf1ff] p-4">
              <p className="text-[13px] font-bold text-[#101828]">
                총{" "}
                {formatDurationMinutes(
                  durationPickerHours * 60 + durationPickerMinutes,
                )}
              </p>
              <p className="mt-1 text-base font-bold text-[#244ff1] tabular-nums">
                {validStart ? formatTimeRange(
                  validStart,
                  durationPickerHours * 60 + durationPickerMinutes,
                ) : "먼저 경기 날짜와 시작 시간을 선택해 주세요."}
              </p>
            </div>

            <div className="flex gap-2">
              <Button
                type="button"
                size="lg"
                variant="secondary"
                className="flex-1"
                onClick={() => setDurationPickerOpen(false)}
              >
                취소
              </Button>
              <Button
                type="button"
                size="lg"
                className="flex-1"
                disabled={
                  durationPickerHours === 0 && durationPickerMinutes === 0
                }
                onClick={applyCustomDuration}
              >
                적용
              </Button>
            </div>
          </div>
        </SheetContent>
      </Sheet>

      <ProfileCompletionSheet
        open={profileSheetOpen}
        onOpenChange={setProfileSheetOpen}
        profile={resolvedProfile}
        title="모집 전에 선수 정보를 입력해 주세요"
        description="모집 글에는 닉네임과 선택한 경기 난이도가 표시돼요. 저장 후 게시할 내용을 확인하세요."
        onCompleted={(profile) => {
          setCompletedProfile(profile);
          reviewListing(profile);
        }}
      />
    </div>
  );
}

type Source = { sourceId?: string; editing?: boolean };

function ListingEditor({ currentProfile, sourceId, editing, demo }: Source & {
  currentProfile?: Profile | null;
  demo?: ReturnType<typeof useDemoApp>;
}) {
  const [draft, setDraft] = useState<ListingTemplate | null>();
  const [recent, setRecent] = useState<ListingTemplate[]>();
  const [status, setStatus] = useState("");
  const owner = currentProfile?.id;
  const matches = demo?.state.matches;
  const requests = demo?.state.participationRequests;

  useEffect(() => {
    if (!sourceId || !owner || matches) return;
    let active = true;
    void listingDraftsAction(owner, sourceId, editing)
      .then(result => { if (active) setDraft(result.ok ? result.value[0] ?? null : null); })
      .catch(() => { if (active) setDraft(null); });
    return () => { active = false; };
  }, [editing, sourceId, owner, matches]);

  let template = draft;
  if (sourceId && matches) {
    const row = matches.find(m => m.id === sourceId && m.creator_profile_id === owner && !m.on_hold && m.status !== "cancelled");
    template = !row || (editing && (row.status !== "open" || requests?.some(r => r.match_id === row.id)))
      ? null : listingTemplate(row, editing);
  }

  async function browse() {
    if (!owner) return;
    setStatus("지난 경기를 불러오는 중이에요.");
    try {
      const previous = matches ? matches
        .filter(m => m.creator_profile_id === owner && !m.on_hold && m.status !== "cancelled" && Date.parse(m.start_at) < Date.now())
        .sort((a, b) => Date.parse(b.start_at) - Date.parse(a.start_at)).slice(0, 5)
        .map(m => listingTemplate(m)) : unwrapAction(await listingDraftsAction(owner));
      setRecent(previous);
      setStatus(previous.length ? "" : "아직 복사할 지난 경기가 없어요.");
    } catch { setStatus("지난 경기를 불러오지 못했어요. 다시 시도해 주세요."); }
  }

  if (sourceId && (!owner || template === null)) return (
    <div role="alert" className="space-y-3 rounded-xl bg-white p-5">
      <p>이 모집 글을 불러올 수 없어요. 내 모집 글만 복사할 수 있고 신청이 접수되면 수정할 수 없어요.</p>
      <Link className="inline-flex min-h-11 items-center font-bold text-accent" href="/activity?tab=listings" prefetch={false}>내 모집으로 돌아가기</Link>
    </div>
  );
  if (sourceId && !template) return <p role="status">경기 내용을 확인하고 있어요.</p>;
  const target: EditTarget | undefined = editing && template ? { id: template.id, version: template.version } : undefined;
  return <>
    {owner && !sourceId && (
      <details onToggle={event => { if (event.currentTarget.open) void browse(); }}
        className="rounded-xl bg-white px-4 text-sm">
        <summary className="min-h-11 cursor-pointer py-3 font-bold text-accent">지난 모집 글 복사</summary>
        <p role="status" className="pb-3 empty:hidden">{status}</p>
        {recent?.length ? <p>경기를 선택하면 작성 중인 내용을 바꾸고 새 일정을 입력합니다.</p> : null}
        {recent?.map(item => <Link key={item.id} href={"/create?copy=" + encodeURIComponent(item.id)}
          prefetch={false} className="flex min-h-12 items-center justify-between gap-2 border-b border-[#e8edf5] py-2 wrap-anywhere">
          <span>{scheduleDay.format(Date.parse(item.start))} · {item.place.name}</span><ChevronRight aria-hidden className="size-4 shrink-0" />
        </Link>)}
      </details>
    )}
    <CreateListingFormBody currentProfile={currentProfile} template={template ?? undefined} editing={editing}
      profileCompletionEnabled={!demo}
      onCreateListing={async input => demo ? demo.actions.createMatch(input, target)
        : unwrapAction(await createMatchAction(input, target))} />
  </>;
}

function DemoCreateListingForm(props: Source) {
  const demo = useDemoApp();
  if (!demo.hydrated) return <p role="status">경기 정보를 불러오고 있어요.</p>;
  return <ListingEditor {...props} key={demo.currentProfile?.id} currentProfile={demo.currentProfile} demo={demo} />;
}

export function CreateListingForm({
  currentProfile,
  dataSource = currentProfile !== undefined ? "supabase" : "demo",
  ...source
}: Source & {
  currentProfile?: Profile | null;
  dataSource?: AppDataSource;
}) {
  const { profile: shellProfile, ready, failed } = useCurrentProfileState();
  const initialProfile = currentProfile === undefined ? shellProfile : currentProfile;
  if (dataSource === "demo") return <DemoCreateListingForm {...source} />;
  if (currentProfile === undefined && failed) return <ProfileLoadError />;
  if (currentProfile === undefined && !ready) {
    return <p role="status" className="p-4 text-sm text-[#556277]">프로필을 불러오고 있어요.</p>;
  }
  // Completing a first profile updates the context in place. Keep the new
  // draft mounted through that save. Account switches reload the app shell.
  return <ListingEditor {...source} key={source.sourceId ? initialProfile?.id : "new"} currentProfile={initialProfile ?? null} />;
}
