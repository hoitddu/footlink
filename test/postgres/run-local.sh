#!/usr/bin/env bash
# Requires an unprivileged user with PostgreSQL 16 initdb and pg_ctl on PATH.
# No Supabase project, application credentials or existing DB is used.
set -euo pipefail
cd "$(dirname "$0")"
unset DATABASE_URL PGSERVICE PGSERVICEFILE PGOPTIONS PGHOSTADDR PGSSLMODE PGDATA PGPASSFILE
export PGHOST=127.0.0.1 PGPORT=54375 PGUSER=postgres PGDATABASE=postgres
command -v initdb >/dev/null
command -v pg_ctl >/dev/null
run_suite() (
  set -euo pipefail
  export PGPASSWORD="$(node -e "console.log(require('node:crypto').randomUUID())")"
  tmp=$(mktemp -d /tmp/footlink-pg.XXXXXXXX)
  export FOOTLINK_TEST_CLUSTER="$tmp/data"
  cleanup() {
    if [[ -e "$tmp/data/postmaster.pid" ]]; then
      pg_ctl -w -D "$tmp/data" -m fast stop >/dev/null || return 1
    fi
    if [[ "$tmp" == /tmp/footlink-pg.???????? ]]; then rm -rf -- "$tmp"; fi
  }
  trap cleanup EXIT
  initdb --encoding=UTF8 --locale=C --auth-local=reject --auth-host=scram-sha-256 \
    --pwfile=<(printf '%s\n' "$PGPASSWORD") -U postgres -D "$tmp/data" >/dev/null
  pg_ctl -D "$tmp/data" -l "$tmp/server.log" -o "-h 127.0.0.1 -k '' -p 54375" -w start >/dev/null
  node bootstrap.mjs
  PGDATABASE=beta_lab node "$1"
)
run_suite beta-db.cjs
run_suite operations.cjs
