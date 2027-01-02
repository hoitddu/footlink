"use server";

import { revalidatePath } from "next/cache";

import { getEnrollmentAction } from "@/app/actions/account";

import { invalidateActivitySnapshotServerCache } from "@/lib/activity-snapshot-server-cache";
import { isAppError, toUserFacingError } from "@/lib/errors";
import { validateProfile } from "@/lib/listing-validation";
import { getCurrentProfile, upsertCurrentProfile } from "@/lib/repositories/profiles";
import type { UpdateProfileInput } from "@/lib/types";

export async function upsertProfileAction(input: UpdateProfileInput, expectedProfileId: string | null) {
  try {
    const errorMessage = validateProfile(input);
    if (errorMessage) {
      throw new Error(errorMessage);
    }
    const [status, current] = await Promise.all([getEnrollmentAction(), getCurrentProfile()]);
    if (!status.enrolled) {
      throw new Error("경기 신청이나 모집을 시작할 때 프로필을 설정해 주세요.");
    }
    // A form opened before an account switch must not overwrite the new account.
    if ((current?.id ?? null) !== expectedProfileId) {
      throw new Error("프로필이 변경됐어요. 새로고침한 후 다시 시도해 주세요.");
    }
    const profile = await upsertCurrentProfile(input);

    invalidateActivitySnapshotServerCache(profile.id);

    revalidatePath("/profile");
    revalidatePath("/create");
    revalidatePath("/activity");
    revalidatePath("/home");

    return profile;
  } catch (error) {
    if (isAppError(error)) {
      throw error;
    }

    throw toUserFacingError(error, "프로필을 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.");
  }
}
