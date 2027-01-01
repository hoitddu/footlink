"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";

import { MessageCircle, Shirt } from "lucide-react";

import { PlayerFields } from "@/components/profile/player-fields";
import { saveProfile } from "@/components/profile/profile-save";
import { FlashBanner } from "@/components/app/flash-banner";
import { Button, ChoiceButton } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { AppDataSource } from "@/lib/app-config";
import { REGION_OPTIONS, SPORT_OPTIONS } from "@/lib/constants";
import { DIRECT_CONTACT_OPTIONS, normalizeContactValue } from "@/lib/contact";
import { ProfileLoadError } from "@/components/profile/profile-load-error";
import { useCurrentProfileState } from "@/lib/current-profile-context";
import { useDemoApp } from "@/lib/demo-state/provider";
import { getUserFacingErrorMessage } from "@/lib/errors";
import { validateProfile } from "@/lib/listing-validation";
import type { DirectContactType, Profile, SportType } from "@/lib/types";

type SaveProfileInput = {
  nickname: string;
  age: number;
  skill_level: Profile["skill_level"];
  preferred_sport: SportType | null;
  preferred_regions: string[];
  open_chat_link: string;
  phone_number: string;
  default_contact_type: DirectContactType;
};

function ProfileEditor({
  profile,
  returnTo,
  flash,
  onSaveProfile,
  onReset,
}: {
  profile: Profile | null;
  returnTo?: string;
  flash?: "saved";
  onSaveProfile: (input: SaveProfileInput) => Promise<Profile | void>;
  onReset?: () => void;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [nickname, setNickname] = useState(profile?.nickname ?? "");
  const [ageBand, setAgeBand] = useState<number>(profile?.age ?? 20);
  const [skillLevel, setSkillLevel] = useState<Profile["skill_level"]>(
    profile?.skill_level ?? "mid",
  );
  const [preferredSport, setPreferredSport] = useState<SportType | null>(
    profile?.preferred_sport ?? "futsal",
  );
  const [openChatLink, setOpenChatLink] = useState(
    profile?.open_chat_link ?? "",
  );
  const [phoneNumber, setPhoneNumber] = useState(profile?.phone_number ?? "");
  const [defaultContactType, setDefaultContactType] =
    useState<DirectContactType>(
      profile?.default_contact_type ??
        (profile?.open_chat_link
          ? "openchat"
          : profile?.phone_number
            ? "phone"
            : "openchat"),
    );
  const [isSaving, setIsSaving] = useState(false);
  const [localFlash, setLocalFlash] = useState<"saved" | undefined>(undefined);
  const [localFlashAt, setLocalFlashAt] = useState<string | undefined>(
    undefined,
  );
  const [error, setError] = useState("");
  const saveLockRef = useRef(false);
  const flashParam = searchParams.get("flash");
  const flashAt = searchParams.get("flashAt");
  const resolvedFlash =
    flashParam === "saved" ? "saved" : (localFlash ?? flash);

  useEffect(() => {
    setNickname(profile?.nickname ?? "");
    setAgeBand(profile?.age ?? 20);
    setSkillLevel(profile?.skill_level ?? "mid");
    setPreferredSport(profile?.preferred_sport ?? "futsal");
    setOpenChatLink(profile?.open_chat_link ?? "");
    setPhoneNumber(profile?.phone_number ?? "");
    setDefaultContactType(
      profile?.default_contact_type ??
        (profile?.open_chat_link
          ? "openchat"
          : profile?.phone_number
            ? "phone"
            : "openchat"),
    );
  }, [profile]);

  async function handleSave() {
    if (saveLockRef.current) {
      return;
    }

    if (ageBand < 19) {
      setError("만 19세 이상만 초대 베타에 참여할 수 있어요. 연령대를 확인해 주세요.");
      return;
    }

    const draft: SaveProfileInput = {
      nickname: nickname.trim(),
      age: ageBand,
      skill_level: skillLevel,
      preferred_sport: preferredSport,
      preferred_regions: [REGION_OPTIONS[0].label],
      open_chat_link: openChatLink.trim(),
      phone_number: phoneNumber.trim(),
      default_contact_type: defaultContactType,
    };
    const validationError = validateProfile(draft);
    if (validationError) {
      setError(validationError);
      return;
    }

    setError("");
    saveLockRef.current = true;
    setIsSaving(true);

    try {
      await onSaveProfile({
        ...draft,
        phone_number: normalizeContactValue("phone", draft.phone_number),
      });

      if (returnTo) {
        router.push(returnTo);
        return;
      }

      const nextFlashAt = Date.now();
      setLocalFlash("saved");
      setLocalFlashAt(String(nextFlashAt));

      if (typeof window !== "undefined") {
        window.history.replaceState(
          null,
          "",
          `/profile?flash=saved&flashAt=${nextFlashAt}`,
        );
      }
    } catch (saveError) {
      setError(
        getUserFacingErrorMessage(saveError, "프로필을 저장하지 못했습니다."),
      );
    } finally {
      saveLockRef.current = false;
      setIsSaving(false);
    }
  }

  return (
    <div className="min-w-0 space-y-4 pb-4 text-[#101828]" onChange={() => setError("")}>
      <section className="surface-card min-w-0 space-y-5 p-4 sm:p-6">
        <h2 className="flex flex-wrap items-center gap-2 text-[19px] font-extrabold tracking-tight">
          <Shirt aria-hidden="true" className="size-5 text-[#244ff1]" />
          선수 정보
        </h2>
        <PlayerFields
          nickname={nickname}
          setNickname={setNickname}
          ageBand={ageBand}
          setAgeBand={setAgeBand}
          skillLevel={skillLevel}
          setSkillLevel={setSkillLevel}
        />
        <fieldset className="min-w-0">
          <legend className="mb-2 text-sm font-bold">선호 종목</legend>
          <div className="grid grid-cols-2 gap-2">
            {SPORT_OPTIONS.map((sport) => (
              <ChoiceButton
                key={sport.value}
                selected={preferredSport === sport.value}
                onClick={() => setPreferredSport(sport.value)}
              >
                {sport.label}
              </ChoiceButton>
            ))}
          </div>
        </fieldset>
      </section>

      <section className="surface-card min-w-0 space-y-5 p-4 sm:p-6">
        <div>
          <h2 className="flex flex-wrap items-center gap-2 text-[19px] font-extrabold tracking-tight">
            <MessageCircle aria-hidden="true" className="size-5 text-[#244ff1]" />
            모집용 연락처
            <span className="rounded-md bg-[#f1f4f9] px-2 py-0.5 text-[13px] font-semibold text-[#556277]">선택</span>
          </h2>
          <p className="mt-1.5 break-keep text-sm leading-5 text-[#556277]">
            {onReset ? "미리보기에는 실제 연락처를 입력하지 마세요." : "저장한 연락처는 모집 글을 쓸 때 자동으로 입력돼요."}
          </p>
        </div>
        <fieldset className="min-w-0">
          <legend className="mb-2 text-sm font-bold">기본 연락 방식</legend>
          <div className="grid grid-cols-2 gap-2">
            {DIRECT_CONTACT_OPTIONS.map((option) => (
              <ChoiceButton
                key={option.value}
                selected={defaultContactType === option.value}
                onClick={() => setDefaultContactType(option.value)}
              >
                {option.label}
              </ChoiceButton>
            ))}
          </div>
        </fieldset>
        <label className="block space-y-2">
          <span className="block text-sm font-bold">오픈채팅 링크</span>
          <Input
            value={openChatLink}
            onChange={(event) => setOpenChatLink(event.target.value)}
            placeholder="https://open.kakao.com/o/..."
            inputMode="url"
            autoCapitalize="none"
            spellCheck={false}
          />
        </label>
        <label className="block space-y-2">
          <span className="block text-sm font-bold">휴대폰 번호</span>
          <Input
            value={phoneNumber}
            onChange={(event) => setPhoneNumber(event.target.value)}
            inputMode="tel"
            autoComplete="tel-national"
            placeholder="01012345678"
          />
        </label>
      </section>

      {error ? (
        <p role="alert" className="rounded-2xl bg-[#fff0e9] px-4 py-3 text-sm font-semibold text-[#923415]">
          {error}
        </p>
      ) : null}
      <FlashBanner
        key={localFlashAt ?? flashAt ?? resolvedFlash ?? "profile-flash"}
        flash={resolvedFlash}
        placement="cta"
        durationMs={2800}
      />
      <div className="flex gap-2">
        <Button size="lg" className="min-w-0 flex-[2] whitespace-normal" type="button" onClick={handleSave} disabled={isSaving}>
          {isSaving ? "저장 중..." : "저장하기"}
        </Button>
        {onReset ? (
          <Button className="min-w-0 flex-1 whitespace-normal" type="button" variant="secondary" onClick={onReset}>
            데모 초기화
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function DemoProfileForm({
  returnTo,
  flash,
}: {
  returnTo?: string;
  flash?: "saved";
}) {
  const { currentProfile, actions } = useDemoApp();

  return (
    <ProfileEditor
      profile={currentProfile ?? null}
      returnTo={returnTo}
      flash={flash}
      onSaveProfile={async (input) => {
        actions.updateCurrentProfile(input);
      }}
      onReset={() => actions.resetDemoState()}
    />
  );
}

export function ProfileForm({
  profile,
  returnTo,
  flash,
  dataSource = profile !== undefined ? "supabase" : "demo",
}: {
  profile?: Profile | null;
  returnTo?: string;
  flash?: "saved";
  dataSource?: AppDataSource;
}) {
  const { profile: shellProfile, ready, failed } = useCurrentProfileState();
  const initialProfile = profile === undefined ? shellProfile : profile;

  if (dataSource === "supabase") {
    if (profile === undefined && failed) return <ProfileLoadError hideHeader />;
    if (profile === undefined && !ready) {
      return (
        <div className="space-y-4">
          <p role="status" className="surface-card p-4 text-sm text-[#556277]">프로필을 불러오고 있어요.</p>
        </div>
      );
    }

    return (
      <ProfileEditor
        profile={initialProfile ?? null}
        returnTo={returnTo}
        flash={flash}
        onSaveProfile={async (input) => {
          return saveProfile({
            nickname: input.nickname.trim(),
            age: input.age,
            preferred_mode:
              (initialProfile ?? shellProfile)?.preferred_mode ?? "solo",
            preferred_sport: input.preferred_sport,
            preferred_regions: input.preferred_regions,
            skill_level: input.skill_level,
            open_chat_link: input.open_chat_link || null,
            phone_number: input.phone_number || null,
            default_contact_type: input.default_contact_type,
          }, initialProfile?.id ?? null);
        }}
      />
    );
  }

  return <DemoProfileForm returnTo={returnTo} flash={flash} />;
}
