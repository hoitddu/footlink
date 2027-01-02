"use server";

import { revalidatePath } from "next/cache";
import { getAppDataSource } from "@/lib/app-config";
import { readDecisions } from "@/lib/launch-checks";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export async function saveLaunchChecks(_prev: string, form: FormData): Promise<string> {
  const choices = readDecisions(form);
  if (!choices || getAppDataSource() !== "supabase") return "화면을 새로고침하고 다시 확인해 주세요.";
  const unknown = "저장 결과를 확인할 수 없어요. 새로고침하고 저장된 항목과 초대 상태를 확인하세요.";
  try {
    const { data, error } = await (await createServerSupabaseClient())
      .rpc("save_launch_checks", choices).abortSignal(AbortSignal.timeout(8000));
    if (error?.message === "OPERATOR_REQUIRED") return "운영자 계정으로 다시 로그인해 주세요.";
    if (error || data !== true) return unknown;
    revalidatePath("/ops");
    return "saved";
  } catch { return unknown; }
}
