import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
const sample = {
  NEXT_PUBLIC_APP_DATA_SOURCE:"supabase", NEXT_PUBLIC_SUPABASE_URL:"https://database.example.invalid",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:"sb_publishable_synthetic",
  FOOTLINK_SUPPORT_EMAIL:"check@synthetic-footlink.kr", FOOTLINK_PRIVACY_OWNER:"테스트 전용 책임자",
  FOOTLINK_PRIVACY_RETENTION:"테스트 전용 보관 기간과 파기 방법",
  FOOTLINK_PRIVACY_PROCESSORS:"테스트 전용 처리 위탁 표시",
  FOOTLINK_PRIVACY_TRANSFER:"테스트 전용 이전 처리 표시",
};
function run(env, status, ...flags) {
  const result = spawnSync(process.execPath, ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON","scripts/check-launch.mjs",...flags], {env,encoding:"utf8"});
  const output = result.stdout + result.stderr;
  assert.equal(result.status, status, output);
  assert.doesNotMatch(output, /synthetic|테스트 전용|private-fixture/);
  return output;
}
test("launch environment never outputs policy values or secrets, refuses incomplete or preview configuration", () => {
  assert.match(run(sample, 0), /형식 점검 통과/);
  assert.match(run({},1), /FOOTLINK_SUPPORT_EMAIL/);
  for (const patch of [{VERCEL_ENV:"preview"},{FOOTLINK_PRIVACY_OWNER:"책임자 미정"},
    {NEXT_PUBLIC_NAVER_SEARCH_ENABLED:"true"},{NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:"sb_secret_private-fixture"},
    {SUPABASE_SERVICE_ROLE_KEY:"private-fixture"},{NEXT_PUBLIC_NAVER_SEARCH_CLIENT_SECRET:"private-fixture"}]) {
    run({...sample,...patch},1);
  }
});

test("Kakao launch checks the live return origin, provider and disclosures without printing values", () => {
  const ready = {...sample, FOOTLINK_OAUTH_PROVIDERS:"kakao", FOOTLINK_OAUTH_ORIGIN:"https://footlink-gray.vercel.app"};
  run(ready, 0, "--kakao");
  assert.match(run(sample, 1, "--kakao"), /FOOTLINK_OAUTH_PROVIDERS/);
  assert.match(run({...ready, FOOTLINK_OAUTH_PROVIDERS:"other-kakao"}, 1, "--kakao"), /FOOTLINK_OAUTH_PROVIDERS/);
  for (const origin of ["", "https://private-fixture.invalid", ready.FOOTLINK_OAUTH_ORIGIN+"/auth/callback"]) {
    assert.match(run({...ready, FOOTLINK_OAUTH_ORIGIN:origin}, 1, "--kakao"), /FOOTLINK_OAUTH_ORIGIN/);
  }
  const missing = run({...ready, FOOTLINK_PRIVACY_OWNER:"", FOOTLINK_PRIVACY_RETENTION:""}, 1, "--kakao");
  assert.match(missing, /FOOTLINK_PRIVACY_OWNER/);
  assert.match(missing, /FOOTLINK_PRIVACY_RETENTION/);
});
