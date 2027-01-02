"use server";

import { revalidatePath } from "next/cache";
import { publicPolicy } from "@/lib/support-email";
import { getAppDataSource } from "@/lib/app-config";
import { assertDatabaseId } from "@/lib/listing-validation";
import { isResolution } from "@/lib/refund";
import { decisions, gates, reports, validEvidence } from "@/lib/beta-safety";
import { createServerSupabaseClient, getServerAuthUser } from "@/lib/supabase/server";

export type Result = { ok: boolean; message: string; code?: string };
const bad = (message: string): Result => ({ ok: false, message });
const success = (message: string): Result => ({ ok: true, message });
const field = (data: FormData, name: string) => String(data.get(name) ?? "").trim();

export async function safetyAction(form: FormData): Promise<Result> {
  const action = field(form, "action");
  const kind = field(form, "kind");
  const note = field(form, "note");
  if (action === "report" && (!Object.hasOwn(reports, kind) || !validEvidence(note,500))) {
    return bad("연락처나 링크 없이 내용을 2~500자로 적어 주세요.");
  }
  if (!["report","block","unblock"].includes(action)) return bad("작업을 다시 선택해 주세요.");
  if (getAppDataSource() === "demo") return success("연습이 끝났어요. 실제 신고나 차단은 이루어지지 않아요.");
  try {
    const id = field(form, "target");
    const match = field(form, "match");
    assertDatabaseId(id);
    if (action !== "unblock") assertDatabaseId(match);
    if (!(await getServerAuthUser())) return bad("계정에서 로그인한 뒤 다시 시도해 주세요.");
    const client = await createServerSupabaseClient();
    const params = { p_match_id: match || null, p_target_id: id };
    const { data, error } = action === "report"
      ? await client.rpc("beta_case", { ...params, p_kind: kind, p_note: note })
      : await client.rpc("beta_block", { ...params, p_block: action === "block" });
    if (error?.message === "RATE_LIMIT_HOUR") {
      return bad("시간당 요청 한도에 도달했어요. 긴급한 상황이면 안전을 확보하고 도움을 요청하세요. 운영 문의 방법은 이 화면에서 확인할 수 있어요.");
    }
    if (error || !data) return bad("대상과 프로필을 확인해 주세요. 저장하지 못했어요.");
    revalidatePath("/safety");
    revalidatePath("/activity");
    if (match) revalidatePath(`/match/${match}`);
    revalidatePath("/home");
    if (action === "report") return success("접수했어요. 처리 내역에서 답변을 확인하세요.");
    return success(action === "block" ? "차단했어요. 기존 참가 취소는 내 활동에서 요청하세요." : "차단을 해제했어요.");
  } catch {
    return bad("요청을 처리하지 못했어요. 새로고침 후 다시 시도해 주세요.");
  }
}

export async function opsAction(form: FormData): Promise<Result> {
  const op = field(form,"action");
  const value = field(form,"value");
  const text = field(form,"note");
  if (getAppDataSource() !== "supabase" || !form.has("confirmed")) return bad("대상과 처리 내용을 확인해 주세요.");
  try {
    const client = await createServerSupabaseClient();
    const { data: status, error: authError } = await client.rpc("beta_status");
    if (authError || status?.operator !== true || status.suspended) return bad("운영자 권한을 확인해 주세요.");
    let result;
    if (Object.hasOwn(decisions,op)) {
      assertDatabaseId(value);
      if (!validEvidence(text,500)) return bad("개인정보를 제외한 답변을 2~500자로 입력하세요.");
      result = await client.rpc("beta_moderate", { p_case:value, p_action:op, p_reply:text });
    } else if (op === "refund") {
      assertDatabaseId(value);
      const resolution = field(form, "resolution");
      if (!isResolution(resolution)) return bad("정산 내역을 확인한 뒤 환불 상태를 선택하세요.");
      const version = Number(field(form, "version"));
      if (!Number.isSafeInteger(version) || version < 1) return bad("최신 정산 기록을 다시 확인해 주세요.");
      result = await client.rpc("beta_resolve_refund", { p_request_id: value, p_resolution: resolution, p_version: version });
      if (!result.error && result.data !== true) return bad("환불 상태를 확인하지 못했어요.");
    } else if (op === "approve") {
      assertDatabaseId(value);
      result = await client.rpc("cancel_match_request_confirmation",{ p_request_id:value, p_host_note:null });
    } else {
      if (!publicPolicy(process.env) && (op === "start" || op === "invite" || (op === "check" && value === "P08" && text))) {
        return bad("개인정보 처리방침의 책임자·문의처·보관·위탁·국외 처리 내용을 먼저 게시하세요.");
      }
      if (op === "retire" || (op === "invite" && value)) assertDatabaseId(value);
      if (!["check","pause","start","invite","mode","retire"].includes(op) ||
          (op === "mode" && !["pilot","listed"].includes(value)) ||
          ((op === "mode" || op === "retire") && !validEvidence(text,200)) ||
          (op === "check" && (!Object.hasOwn(gates,value) || (text && !validEvidence(text,200)))) ||
          (op === "start" && !["5","10","30"].includes(value))) return bad("처리할 항목과 근거를 확인하세요.");
      result = await client.rpc("beta_control",{ p_action:op,p_value:value,p_evidence:text });
    }
    if (result.error) {
      if (result.error.message === "STAGE_INCOMPLETE") return bad("5명과 10명 시험을 차례로 마친 뒤 책임자의 승인 기록을 남겨 주세요.");
      if (result.error.message === "PILOT_MATCH_REQUIRED") return bad("운영자가 대관 내역을 확인한 경기 중 남은 자리가 있는 경기를 선택하세요.");
      if (result.error.message === "OPEN_OBLIGATIONS") return bad("진행 중인 경기·신청·출석·정산을 마쳐야 정원을 회수할 수 있어요.");
      if (result.error.message === "ERASURE_UNVERIFIED") return bad("실제 삭제를 확인한 뒤 완료할 수 있어요. 삭제 전에는 처리 중으로 남겨 주세요.");
      if (result.error.message === "SAFETY_REVIEW_PENDING") return bad("이 경기에 남은 중대 신고를 모두 처리한 뒤 제한을 해제하세요.");
      if (result.error.message === "SETTLEMENT_CHANGED") return bad("다른 담당자가 기록을 바꿨어요. 새로고침하고 실제 이체 내역과 다시 대조하세요.");
      if (result.error.message === "BACKUP_REQUIRED") return bad("단계별 초대에는 이메일 인증을 마친 운영자와 대체 담당자가 필요해요.");
      if (result.error.message === "GATE_INCOMPLETE") return bad("필수 확인 항목이나 미해결 중대 신고가 남아 있어요.");
      if (result.error.message === "SUPPLY_INCOMPLETE") return bad("모집자 5명, 3일 이상에 걸친 경기 10건, 한 모집자 비중 40% 이하가 필요해요.");
      if (result.error.message === "CAPACITY_IN_USE") return bad("등록 회원과 유효한 미사용 코드 수를 합한 값보다 낮게 설정할 수 없어요.");
      if (result.error.message === "CAPACITY") return bad("발급 가능한 초대가 남아 있지 않아요.");
      return bad("현재 상태에서는 처리할 수 없어요. 최신 상태를 확인하세요.");
    }
    if (op === "invite" && (typeof result.data !== "string" || !/^[A-Z0-9]{16}$/.test(result.data))) {
      return bad("발급 결과를 확인할 수 없어요. 추가 발급 전에 미사용 코드 수를 확인해 주세요.");
    }
    if (op === "refund" || op === "approve") revalidatePath("/attendance");
    if (op === "approve") revalidatePath("/notifications");
    if (op === "resolve") revalidatePath("/attendance");
    revalidatePath("/ops");
    revalidatePath("/home");
    revalidatePath("/activity");
    return op === "invite" ? { ok:true, code:result.data, message:"한 번만 보이는 7일용 초대 코드예요." } : success("처리를 기록했어요.");
  } catch {
    return bad("저장 결과를 확인하지 못했어요. 새로고침 후 확인하세요.");
  }
}
