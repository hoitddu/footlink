"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { saveProfile } from "@/components/profile/profile-save";
import { Button } from "@/components/ui/button";
import { PlayerFields } from "@/components/profile/player-fields";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { REGION_OPTIONS } from "@/lib/constants";
import { createAppError, getUserFacingErrorMessage } from "@/lib/errors";
import { isProfileComplete } from "@/lib/profiles";
import type { EntryMode, Profile } from "@/lib/types";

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

export function ProfileCompletionSheet({
  open,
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

  useEffect(() => {
    if (!open) {
      return;
    }

    setNickname(profile?.nickname ?? "");
    setAgeBand(profile?.age ?? 20);
    setSkillLevel(profile?.skill_level ?? "mid");
    setError("");
    setIsSaving(false);
  }, [open, profile]);

  async function handleSave() {
    setError("");
    setIsSaving(true);

    try {
      const savedProfile = await saveProfile({
        nickname: nickname.trim() || profile?.nickname || "플레이어",
        age: ageBand,
        preferred_mode: preferredMode ?? profile?.preferred_mode ?? "solo",
        preferred_sport: profile?.preferred_sport,
        preferred_regions: profile?.preferred_regions.length ? profile.preferred_regions : [regionLabel],
        skill_level: skillLevel,
        open_chat_link: profile?.open_chat_link ?? null,
        phone_number: profile?.phone_number ?? null,
        default_contact_type: profile?.default_contact_type ?? null,
      });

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
      setIsSaving(false);
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent>
        <div className="space-y-5">
          <div className="space-y-2">
            <SheetTitle className="text-[1.35rem] font-bold tracking-[-0.04em] text-[#092e27] break-keep">
              {title}
            </SheetTitle>
            <SheetDescription className="text-sm leading-6 text-[#50635d]">
              {description}
            </SheetDescription>
          </div>

          <div className="space-y-5">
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

            <Button className="w-full" size="lg" type="button" disabled={isSaving} onClick={handleSave}>
              {isSaving ? "저장 중..." : confirmLabel}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
