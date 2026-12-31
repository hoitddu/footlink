"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";

import { MessageCircle, UserRound } from "lucide-react";

import { PlayerFields } from "@/components/profile/player-fields";
import { saveProfile } from "@/components/profile/profile-save";
import { FlashBanner } from "@/components/app/flash-banner";
import { ScreenHeader } from "@/components/app/screen-header";
import { DemoIdentitySwitcher } from "@/components/app/demo-identity-switcher";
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
    <div className="space-y-4 pb-4 text-[#092e27]" onChange={() => setError("")}>
      <ScreenHeader href={returnTo ?? "/home"} ariaLabel={returnTo ? "이전 화면으로 돌아가기" : "홈으로 돌아가기"} />
      {onReset ? <DemoIdentitySwitcher /> : (
        <p className="text-sm leading-5 text-[#50635d]">
          지금은 이 브라우저에서만 프로필과 내 활동을 확인할 수 있어요. 쿠키를 지우면 다시 접근하기 어려워요.
        </p>
      )}

      <section className="surface-card space-y-5 rounded-[20px] p-4">
        <h2 className="flex items-center gap-2 text-lg font-bold tracking-tight">
          <UserRound aria-hidden="true" className="h-5 w-5" />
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
        <fieldset>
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

      <section className="surface-card space-y-5 rounded-[20px] p-4">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold tracking-tight">
            <MessageCircle aria-hidden="true" className="h-5 w-5" />
            모집용 연락처
            <span className="text-sm font-medium text-[#50635d]">선택</span>
          </h2>
          <p className="mt-1.5 break-keep text-sm leading-5 text-[#50635d]">
            {onReset ? "미리보기에는 실제 연락처를 입력하지 마세요." : "자주 쓰는 연락처를 저장하면 모집할 때 자동으로 채워져요."}
          </p>
        </div>
        <fieldset>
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
        <Button size="lg" className="flex-1" type="button" onClick={handleSave} disabled={isSaving}>
          {isSaving ? "저장 중..." : "저장하기"}
        </Button>
        {onReset ? (
          <Button className="flex-1" type="button" variant="secondary" onClick={onReset}>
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
    if (profile === undefined && failed) return <ProfileLoadError />;
    if (profile === undefined && !ready) {
      return (
        <div className="space-y-4">
          <ScreenHeader href={returnTo ?? "/home"} />
          <p role="status" className="surface-card rounded-2xl p-4 text-sm text-[#50635d]">프로필을 불러오고 있어요.</p>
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
          });
        }}
      />
    );
  }

  return <DemoProfileForm returnTo={returnTo} flash={flash} />;
}
