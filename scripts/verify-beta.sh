#!/usr/bin/env bash
# Use a disposable checkout. Only the package audit needs access to the npm registry.
set -euo pipefail
cd "$(dirname "$0")/.."
for file in .env .env.local .env.production .env.production.local; do
  if [[ -e "$file" ]]; then echo "Use a clean checkout without $file" >&2; exit 1; fi
done
unset FOOTLINK_OAUTH_ORIGIN FOOTLINK_OAUTH_PROVIDERS
unset APP_DATA_SOURCE VERCEL_ENV NEXT_PUBLIC_FOOTLINK_PREVIEW NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_ANON_KEY NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
unset NAVER_MAP_CLIENT_SECRET NAVER_SEARCH_CLIENT_ID NAVER_SEARCH_CLIENT_SECRET
unset FOOTLINK_SUPPORT_EMAIL FOOTLINK_PRIVACY_OWNER FOOTLINK_PRIVACY_RETENTION FOOTLINK_PRIVACY_PROCESSORS FOOTLINK_PRIVACY_TRANSFER
export NEXT_TELEMETRY_DISABLED=1 NEXT_PUBLIC_APP_DATA_SOURCE=demo NEXT_PUBLIC_FOOTLINK_AGGREGATES=false
export NEXT_PUBLIC_NAVER_MAPS_ENABLED=false NEXT_PUBLIC_NAVER_SEARCH_ENABLED=false NEXT_PUBLIC_NAVER_MAP_CLIENT_ID=""
export FOOTLINK_EMAIL_OPT_IN="" FOOTLINK_MAIL_MODE=""
command -v initdb >/dev/null
command -v pg_ctl >/dev/null
origin=http://127.0.0.1:3100
with_server() (
  set -euo pipefail
  node_modules/.bin/next start -H 127.0.0.1 -p 3100 &
  pid=$!
  trap 'kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true' EXIT
  for _ in {1..100}; do
    kill -0 "$pid"
    if curl --noproxy '*' -fsS --max-time 2 "$origin/" -o /dev/null 2>/dev/null; then break; fi
    sleep 0.25
  done
  kill -0 "$pid"
  if [[ "$1" == demo ]]; then
    node_modules/.bin/playwright test --config test/playwright.beta.config.ts --reporter=list
    node scripts/watch-beta.mjs "$origin" --demo
  else
    node test/naver-enabled.mjs
  fi
)
npm audit --audit-level=high
npm audit --prefix test/postgres --audit-level=high
npm run lint
npm run test:worker
node --test test/launch-config.mjs test/launch-watch.mjs test/push-worker.mjs
npm run build
node_modules/.bin/tsc --noEmit
with_server demo
export NEXT_PUBLIC_NAVER_MAPS_ENABLED=true NEXT_PUBLIC_NAVER_SEARCH_ENABLED=true NEXT_PUBLIC_NAVER_MAP_CLIENT_ID=local-map-test
npm run build
with_server maps
node test/connected-local.mjs
FOOTLINK_DB_UI=1 bash test/postgres/run-local.sh
echo "FootLink local release checks passed. No deployment was made."
