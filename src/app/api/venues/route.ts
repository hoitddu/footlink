import { NextResponse, type NextRequest } from "next/server";
import { getAppDataSource } from "@/lib/app-config";
import { parseBetaStatus } from "@/lib/current-profile-beta";
import { lookupVenue, makeVenueLimiter, parseLookup, providerConfig, VenueError } from "@/lib/naver-venues";
import { createServerSupabaseClient } from "@/lib/supabase/server";

const allow = makeVenueLimiter();
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const fail = (status: number, error: string) => NextResponse.json({ error }, { status, headers });

async function readInput(request: Request) {
  const limit = 2048;
  if (Number(request.headers.get("content-length")) > limit || !request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0, body = "";
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    bytes += chunk.value.byteLength;
    if (bytes > limit) { await reader.cancel(); return null; }
    body += decoder.decode(chunk.value, {stream:true});
  }
  return parseLookup(JSON.parse(body + decoder.decode()));
}

export async function POST(request: NextRequest) {
  // NextURL normalizes 127.0.0.1 to localhost. Compare with the actual request host.
  const host = request.headers.get("host");
  const site = request.headers.get("sec-fetch-site");
  if (!host || request.headers.get("origin") !== request.nextUrl.protocol + "//" + host ||
      (site !== null && site !== "same-origin") ||
      !/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) {
    return fail(403, "풋링크에서 다시 검색해 주세요.");
  }
  const input = await readInput(request).catch(() => null);
  if (!input) return fail(400, "연락처 없이 구장명이나 시 이름으로 시작하는 지원 지역 주소를 입력해 주세요.");
  const config = providerConfig(input.kind);
  if (!config || getAppDataSource() !== "supabase") return fail(503, "지금은 검색을 사용할 수 없어요. 위치를 직접 입력해 주세요.");
  try {
    const client = await createServerSupabaseClient();
    const { data: { user }, error } = await client.auth.getUser();
    if (error || !user) return fail(401, "로그인 상태를 확인해 주세요.");
    const status = await client.rpc("beta_status");
    if (status.error || !parseBetaStatus(status.data).enrolled) return fail(403, "로그인하고 프로필을 완성하면 구장을 검색할 수 있어요.");
    if (!allow(user.id, Date.now())) return fail(429, "잠시 후 다시 검색하거나 위치를 직접 입력해 주세요.");
    // Shared quota across server instances. Only the service kind reaches the counter.
    // On timeout the reservation may already have committed. Never retry or refund it.
    const budget = await client.rpc("beta_reserve_venue", { p_kind: input.kind })
      .abortSignal(AbortSignal.timeout(2500));
    if (budget.error || budget.data !== "ok") {
      if (!budget.error && budget.data === "limit") return fail(429, "현재 검색 가능 횟수가 남아 있지 않아요. 위치를 직접 입력해 주세요.");
      if (!budget.error && budget.data === "forbidden") return fail(403, "로그인하고 프로필을 완성하면 구장을 검색할 수 있어요.");
      return fail(503, "검색 한도를 확인할 수 없어요. 위치를 직접 입력해 주세요.");
    }
    const places = await lookupVenue(input, config);
    return NextResponse.json({ places }, { headers });
  } catch (error) {
    if (error instanceof VenueError) return fail(error.status, error.message);
    return fail(502, "네이버 검색에 연결할 수 없어요. 잠시 후 다시 시도하거나 위치를 직접 입력해 주세요.");
  }
}
