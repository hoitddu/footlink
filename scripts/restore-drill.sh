#!/usr/bin/env bash
# No user-supplied archive or destination. Only the disposable test runner
# can seed this fixture. No privileged schemas, production accounts or secrets.
set +x
set -euo pipefail
umask 077
fail() { printf '%s\n' "$1" >&2; exit 1; }
[[ $# == 0 ]] || fail 'This drill accepts no archive or target arguments.'
[[ ${FOOTLINK_TEST_CLUSTER:-} =~ ^/tmp/footlink-pg\.[A-Za-z0-9]{8}/data$ &&
   ${FOOTLINK_DRILL_NONCE:-} =~ ^[0-9a-f-]{36}$ &&
   ${PGHOST:-} == 127.0.0.1 && ${PGPORT:-} =~ ^[0-9]{1,5}$ &&
   ${PGDATABASE:-} == beta_lab && ${PGUSER:-} == postgres &&
   -O "$FOOTLINK_TEST_CLUSTER" && ! -L "$FOOTLINK_TEST_CLUSTER" ]] ||
  fail 'Only a disposable FootLink loopback test cluster is allowed.'
unset DATABASE_URL PGSERVICE PGSERVICEFILE PGHOSTADDR PGOPTIONS PGDATA PGPASSFILE
export PGSSLMODE=disable PGCONNECT_TIMEOUT=5
dir=$(cd "$(dirname "$0")" && pwd)
query() { psql -XAtqw -v ON_ERROR_STOP=1 -d "$1" -c "$2"; }
[[ $(query beta_lab 'show data_directory') == "$FOOTLINK_TEST_CLUSTER" &&
   $(query beta_lab 'select nonce from auth.footlink_drill_fixture') == "$FOOTLINK_DRILL_NONCE" &&
   $(query beta_lab "select count(*)=2 and bool_and(email like '%@example.invalid') from auth.users") == t ]] ||
  fail 'Synthetic database guard failed.'
work=$(mktemp -d /tmp/footlink-restore.XXXXXXXX)
trap 'rm -rf -- "$work"' EXIT
trap 'exit 1' HUP INT TERM
key="$work/passphrase"
archive="$work/drill.dump.gpg"
node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))' > "$key"
chmod 0644 "$key"
if bash "$dir/backup-encrypted.sh" "$archive" "$key" >/dev/null 2>&1; then fail 'Insecure key accepted.'; fi
chmod 0600 "$key"
bash "$dir/backup-encrypted.sh" "$archive" "$key"
[[ -s "$archive" && $(stat -c %a "$archive") == 600 ]] || fail 'Archive permissions failed.'
if bash "$dir/backup-encrypted.sh" "$archive" "$key" >/dev/null 2>&1; then fail 'Archive overwrite accepted.'; fi
decrypt() {
  gpg --homedir "$work" --no-options --batch --quiet --no-symkey-cache --no-autostart --pinentry-mode loopback \
    --passphrase-fd 3 --decrypt "$archive" 3<"$1" 2>/dev/null
}
node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))' > "$work/wrong"
if decrypt "$work/wrong" >/dev/null; then fail 'Wrong passphrase accepted.'; fi
dest="footlink_restore_${FOOTLINK_DRILL_NONCE//-/}"
# createdb refuses existing names. Never clean, overwrite or drop any database.
createdb --no-password --template=template0 --maintenance-db=postgres "$dest"
[[ $(query "$dest" 'show data_directory') == "$FOOTLINK_TEST_CLUSTER" &&
   $(query "$dest" "select current_database() = '$dest' and to_regclass('public.matches') is null
     and to_regnamespace('footlink_private') is null") == t ]] || fail 'Target is not an empty fixture.'
# Minimal schema dependencies only, no restored auth accounts or sessions.
psql -Xqw -d "$dest" -v ON_ERROR_STOP=1 <<'SQL'
-- Keep the empty template schema out of the archive namespace.
alter schema public rename to empty_template_public;
create extension if not exists pgcrypto with schema empty_template_public;
create schema auth;
create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, is_anonymous boolean,
  banned_until timestamptz, deleted_at timestamptz);
create table auth.sessions(id uuid primary key, user_id uuid not null, not_after timestamptz);
create table auth.identities(user_id uuid not null, provider text not null);
create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
grant usage on schema auth to anon, authenticated;
SQL
decrypt "$key" | pg_restore --no-password --exit-on-error --no-owner --single-transaction --dbname="$dest"
counts="select jsonb_build_array(
  (select count(*) from public.profiles),(select count(*) from public.matches),
  (select count(*) from public.match_requests where status='confirmed'),
  (select count(*) from footlink_private.members),(select count(*) from footlink_private.cases),
  (select count(*) from footlink_private.holds),(select count(*) from footlink_private.audit),
  (select count(*) from footlink_private.consent_receipts),
  (select count(*) from pg_constraint where connamespace in ('public'::regnamespace,'footlink_private'::regnamespace)
    and contype in ('f','c','p','u') and convalidated))"
[[ $(query beta_lab "$counts") == "$(query "$dest" "$counts")" ]] || fail 'Count or constraint mismatch.'
[[ $(query "$dest" "select
  (select count(*) from public.match_requests r join public.matches m on m.id=r.match_id
    join footlink_private.holds h on h.match_id=m.id where m.on_hold and r.status='confirmed')=1
  and not exists(select from footlink_private.control where recruiting)
  and not exists(select from auth.users) and not exists(select from auth.sessions)
  and not exists(select from footlink_private.push_config) and not exists(select from footlink_private.push_devices)
  and not exists(select from footlink_private.push_jobs) and not exists(select from footlink_private.alerts)
  and not exists(select from footlink_private.invites) and not exists(select from footlink_private.group_links)
  and not exists(select from footlink_private.host_game_links) and not exists(select from footlink_private.host_game_joins)
  and not exists(select from footlink_private.alert_preferences) and not exists(select from footlink_private.trust_opt_ins)
  and footlink_private.launch_permissions_ok() and footlink_private.report_safeguards_ok()") == t ]] ||
  fail 'Restored schema, exclusions, protections or fixture relationship failed.'
# Force actual constraint checks on synthetic records inside a rolled-back transaction.
psql -Xqw -d "$dest" -v ON_ERROR_STOP=1 <<'SQL'
begin;
do $$
begin
  begin
    insert into footlink_private.holds(match_id) values(gen_random_uuid());
    raise exception 'broken foreign key';
  exception when foreign_key_violation then null; end;
  begin
    update footlink_private.control set seats=101;
    raise exception 'broken capacity limit';
  exception when check_violation then null; end;
end $$;
rollback;
SQL
printf '%s\n' 'PASS synthetic encrypted backup to fresh loopback DB, counts, ACL/RLS, safety holds, constraints and exclusions'
