"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { saveProfile } from "@/components/profile/profile-save";
import { Button } from "@/components/ui/button";
import { PlayerFields } from "@/components/profile/player-fields";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { REGION_OPTIONS } from "@/lib/constants";
import { createAppError, getUserFacingErrorMessage } from "@/lib/errors";
import { validateProfile } from "@/lib/listing-validation";
import { isProfileComplete } from "@/lib/profiles";
import type { EntryMode, Profile, UpdateProfileInput } from "@/lib/types";

type ProfileCompletionSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  profile?: Profile | null;
  title?: string;
  description?: string;
  confirmLabel?: string;
  preferredMode?: EntryMode;
  regionLabel?: string;
  refreshOnComplete?: boolean;
  onCompleted?: (profile: Profile) => void;
};

export function ProfileCompletionSheet(props: ProfileCompletionSheetProps) {
  return props.open ? <ProfileEditorSheet {...props} /> : null;
}

function ProfileEditorSheet({
  onOpenChange,
  profile,
  title = "참여 전에 기본 정보를 입력해 주세요",
  description = "닉네임, 연령대, 실력만 입력하면 바로 요청을 보낼 수 있습니다.",
  confirmLabel = "저장하고 계속하기",
  preferredMode,
  regionLabel = REGION_OPTIONS[0].label,
  refreshOnComplete = false,
  onCompleted,
}: ProfileCompletionSheetProps) {
  const router = useRouter();
  const [nickname, setNickname] = useState(profile?.nickname ?? "");
  const [ageBand, setAgeBand] = useState<number>(profile?.age ?? 20);
  const [skillLevel, setSkillLevel] = useState<Profile["skill_level"]>(profile?.skill_level ?? "mid");
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState("");

  const lock = useRef(false);

  async function handleSave() {
    if (lock.current) return;
    if (ageBand < 19) {
      setError("만 19세 이상만 초대 베타에 참여할 수 있어요. 연령대를 확인해 주세요.");
      return;
    }
    const draft: UpdateProfileInput = {
      nickname: nickname.trim(),
      age: ageBand,
      preferred_mode: preferredMode ?? profile?.preferred_mode ?? "solo",
      preferred_sport: profile?.preferred_sport,
      preferred_regions: profile?.preferred_regions.length ? profile.preferred_regions : [regionLabel],
      skill_level: skillLevel,
      open_chat_link: profile?.open_chat_link ?? null,
      phone_number: profile?.phone_number ?? null,
      default_contact_type: profile?.default_contact_type ?? null,
    };
    const validationError = validateProfile(draft);
    if (validationError) {
      setError(validationError);
      return;
    }
    lock.current = true;
    setError("");
    setIsSaving(true);

    try {
      const savedProfile = await saveProfile(draft, profile?.id ?? null);

      if (!isProfileComplete(savedProfile)) {
        throw createAppError("PROFILE_SAVE_INCOMPLETE");
      }

      onCompleted?.(savedProfile);
      onOpenChange(false);

      if (refreshOnComplete) {
        router.refresh();
      }
    } catch (saveError) {
      setError(getUserFacingErrorMessage(saveError, "프로필을 저장하지 못했습니다."));
    } finally {
      lock.current = false;
      setIsSaving(false);
    }
  }

  return (
    <Sheet open onOpenChange={(next) => { if (!lock.current) onOpenChange(next); }}>
      <SheetContent>
        <div className="space-y-5">
          <div className="space-y-2">
            <SheetTitle className="text-[22px] font-extrabold tracking-tight text-[#101828] break-keep">
              {title}
            </SheetTitle>
            <SheetDescription className="text-sm leading-6 text-[#556277]">
              {description}
            </SheetDescription>
          </div>

          <div className="space-y-5" onChange={() => setError("")}>
            <PlayerFields
              nickname={nickname}
              setNickname={setNickname}
              ageBand={ageBand}
              setAgeBand={setAgeBand}
              skillLevel={skillLevel}
              setSkillLevel={setSkillLevel}
            />

            {error ? (
              <p role="alert" className="rounded-2xl bg-[#fff0e9] px-4 py-3 text-sm font-semibold text-[#923415]">
                {error}
              </p>
            ) : null}

            <p className="rounded-xl bg-[#f4f6fa] p-3 text-sm leading-6 text-[#556277]">
              익명 계정은 쿠키를 지우면 복구하기 어려워요. 프로필의 계정 관리에서 이메일을 연결할 수 있어요.
            </p>
            <Button className="w-full whitespace-normal" size="lg" type="button" disabled={isSaving} onClick={handleSave}>
              {isSaving ? "저장 중..." : confirmLabel}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
