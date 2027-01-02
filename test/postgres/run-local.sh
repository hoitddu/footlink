#!/usr/bin/env bash
# Requires an unprivileged user with PostgreSQL 16 initdb and pg_ctl on PATH.
# No Supabase project, application credentials or existing DB is used.
set -euo pipefail
cd "$(dirname "$0")"
unset DATABASE_URL PGSERVICE PGSERVICEFILE PGOPTIONS PGHOSTADDR PGSSLMODE PGDATA PGPASSFILE
export PGHOST=127.0.0.1 PGPORT=15475 PGUSER=postgres PGDATABASE=postgres
command -v initdb >/dev/null
command -v pg_ctl >/dev/null
run_suite() (
  set -euo pipefail
  export PGPASSWORD="$(node -e "console.log(require('node:crypto').randomUUID())")"
  tmp=$(mktemp -d /tmp/footlink-pg.XXXXXXXX)
  export FOOTLINK_TEST_CLUSTER="$tmp/data"
  cleanup() {
    if [[ -e "$tmp/restore/postmaster.pid" ]]; then
      pg_ctl -w -D "$tmp/restore" -m fast stop >/dev/null || return 1
    fi
    if [[ -e "$tmp/data/postmaster.pid" ]]; then
      pg_ctl -w -D "$tmp/data" -m fast stop >/dev/null || return 1
    fi
    if [[ "$tmp" == /tmp/footlink-pg.???????? ]]; then rm -rf -- "$tmp"; fi
  }
  trap cleanup EXIT
  initdb --encoding=UTF8 --locale=C --auth-local=reject --auth-host=scram-sha-256 \
    --pwfile=<(printf '%s\n' "$PGPASSWORD") -U postgres -D "$tmp/data" >/dev/null
  pg_ctl -D "$tmp/data" -l "$tmp/server.log" -o "-h 127.0.0.1 -k '' -p 15475" -w start >/dev/null
  node bootstrap.mjs
  PGDATABASE=beta_lab node "$1"
  if [[ "$1" == delivery.mjs || "$1" == readiness.mjs ]]; then
    # Synthetic, stopped PostgreSQL only. Never point this at a managed database.
    node restore.mjs > "$tmp/before"
    pg_ctl -w -D "$tmp/data" -m fast stop >/dev/null
    cp -a "$tmp/data" "$tmp/restore"
    pg_ctl -D "$tmp/restore" -l "$tmp/restore.log" -o "-h 127.0.0.1 -k '' -p 15475" -w start >/dev/null
    FOOTLINK_TEST_CLUSTER="$tmp/restore" node restore.mjs > "$tmp/after"
    cmp "$tmp/before" "$tmp/after"
    echo "PASS stopped test cluster restored into another directory, aggregates match ($1)"
  fi
)
run_suite beta-db.cjs
run_suite operations.cjs
run_suite readiness.mjs
run_suite listings.cjs
run_suite match-roles.cjs
run_suite delivery.mjs
run_suite contact-retention.mjs
run_suite venue-budget.mjs
run_suite group-invites.mjs
run_suite direct-release.mjs
run_suite open-signup.mjs
run_suite operator-host.mjs
run_suite web-push.mjs
run_suite scoped-reports.mjs
run_suite host-game-links.mjs
run_suite trust-summary.mjs
run_suite backup-drill.mjs
if [[ "${FOOTLINK_DB_UI:-0}" == 1 ]]; then
  FOOTLINK_PLAIN_SIGNUP=0 run_suite ui-participation.mjs
  FOOTLINK_PLAIN_SIGNUP=1 run_suite ui-participation.mjs
  FOOTLINK_PLAIN_SIGNUP=create run_suite ui-participation.mjs
fi
