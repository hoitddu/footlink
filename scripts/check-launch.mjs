// Node 24. Inspect the current web environment only. Never load files or contact vendors.
import { incompletePolicy, policyLabels } from "../src/lib/support-email.ts";

const env = process.env;
const problems = [];
const configured = key => !!env[key]?.trim();
if ((env.NEXT_PUBLIC_APP_DATA_SOURCE ?? env.APP_DATA_SOURCE) !== "supabase" ||
    env.VERCEL_ENV === "preview" || env.NEXT_PUBLIC_FOOTLINK_PREVIEW === "demo") problems.push("운영용 데이터 연결 대상 확인");
try {
  const url = new URL(env.NEXT_PUBLIC_SUPABASE_URL);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/") throw Error();
} catch {
  problems.push("NEXT_PUBLIC_SUPABASE_URL 확인");
}
const key = (env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? env.NEXT_PUBLIC_SUPABASE_ANON_KEY)?.trim();
function isClientKey(value) {
  if (!value) return false;
  if (/^sb_publishable_[a-zA-Z0-9_-]+$/.test(value)) return true;
  try {
    const parts = value.split(".");
    return parts.length === 3 && parts.every(Boolean) &&
      JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")).role === "anon";
  } catch { return false; }
}
if (!isClientKey(key)) problems.push("Supabase 웹 공개 키 종류 확인");
if (["SUPABASE_SERVICE_ROLE_KEY", "RESEND_API_KEY", "FOOTLINK_MAIL_MODE"].some(configured) ||
    Object.keys(env).some(k => k.startsWith("NEXT_PUBLIC_") && /SECRET|SERVICE_ROLE|PRIVATE_KEY|PASSWORD|RESEND_API_KEY/.test(k) && configured(k))) {
  problems.push("웹 배포 환경에서 관리 권한과 별도 발송기 자격 증명 제거");
}
for (const name of incompletePolicy(env)) problems.push(policyLabels[name] + " · " + name);
// A code-only launch does not require OAuth. Check the Kakao rollout explicitly.
if (process.argv.includes("--kakao")) {
  const providers = env.FOOTLINK_OAUTH_PROVIDERS?.split(",").map(item => item.trim()) ?? [];
  if (!providers.includes("kakao")) problems.push("카카오 로그인 · FOOTLINK_OAUTH_PROVIDERS 확인");
  const origin = env.FOOTLINK_OAUTH_ORIGIN ?? "https://footlink-gray.vercel.app";
  if (!["https://footlink-gray.vercel.app", "https://footlink-gray.vercel.app/"].includes(origin)) {
    problems.push("카카오 로그인 복귀 주소 · FOOTLINK_OAUTH_ORIGIN 확인");
  }
}
for (const [flag, keys] of [
  ["NEXT_PUBLIC_NAVER_MAPS_ENABLED", ["NEXT_PUBLIC_NAVER_MAP_CLIENT_ID", "NAVER_MAP_CLIENT_SECRET"]],
  ["NEXT_PUBLIC_NAVER_SEARCH_ENABLED", ["NAVER_SEARCH_CLIENT_ID", "NAVER_SEARCH_CLIENT_SECRET"]],
]) {
  if (env[flag] === "true" && !keys.every(configured)) problems.push(flag + " 설정에 필요한 인증 정보 확인");
}
if (problems.length) {
  console.error("웹 설정 점검 보류");
  for (const issue of problems) console.error("- " + issue);
  process.exitCode = 1;
} else {
  console.log("웹 설정 형식 점검 통과");
}
console.log("이 점검은 외부 통신 없이 실행됩니다. 실수신·운영자·DB·서비스별 한도와 현장 시험은 별도로 확인하세요.");
