#!/usr/bin/env bash
# Read-only application backup. Do not accept connection URLs or passwords on argv.
set +x
set -euo pipefail
umask 077
fail() { printf '%s\n' "$1" >&2; exit 1; }
[[ $# == 2 ]] || fail 'Usage: backup-encrypted.sh OUTPUT.dump.gpg PASSPHRASE_FILE'
dest=$1
secret=$2
private_file() {
  [[ -f "$1" && ! -L "$1" && -O "$1" && -s "$1" && $(stat -c %a -- "$1") == 600 ]]
}
[[ "$secret" == /* ]] && private_file "$secret" || fail 'Use an owned, nonempty regular passphrase file with mode 0600.'
LC_ALL=C awk 'NR>1 || length($0)<24 || /[[:cntrl:]]/ {exit 1}' "$secret" ||
  fail 'Use one line containing at least 24 bytes of random secret material.'
[[ "$dest" == /*.dump.gpg && ! -e "$dest" && ! -L "$dest" && -d "${dest%/*}" ]] ||
  fail 'Choose a new absolute .dump.gpg path in an existing private directory.'
[[ -n ${PGHOST:-} && -n ${PGPORT:-} && -n ${PGUSER:-} && -n ${PGDATABASE:-} ]] ||
  fail 'Explicit PGHOST, PGPORT, PGUSER and PGDATABASE are required.'
[[ $PGPORT =~ ^[0-9]{1,5}$ && $PGHOST =~ ^[A-Za-z0-9.-]+$ && $PGUSER =~ ^[A-Za-z0-9_.-]+$ &&
   $PGDATABASE =~ ^[A-Za-z0-9_-]+$ ]] || fail 'Use individual PostgreSQL connection parameters.'
unset DATABASE_URL PGSERVICE PGSERVICEFILE PGHOSTADDR PGOPTIONS PGDATA
export PGCONNECT_TIMEOUT=10 PGAPPNAME=footlink_readonly_backup
for cmd in gpg pg_dump pg_restore psql; do command -v "$cmd" >/dev/null || fail "Missing $cmd"; done
if [[ -n ${FOOTLINK_TEST_CLUSTER:-} ]]; then
  [[ $FOOTLINK_TEST_CLUSTER =~ ^/tmp/footlink-pg\.[A-Za-z0-9]{8}/data$ &&
     $PGHOST == 127.0.0.1 && $PGDATABASE == beta_lab && $PGUSER == postgres ]] ||
    fail 'Invalid local fixture configuration.'
  export PGSSLMODE=disable
  [[ $(psql -XAtqw -c 'show data_directory' 2>/dev/null) == "$FOOTLINK_TEST_CLUSTER" ]] ||
    fail 'Unexpected local source.'
else
  [[ ${PGSSLMODE:-} == verify-full && -n ${PGSSLROOTCERT:-} && -z ${PGPASSWORD:-} &&
     ${PGPASSFILE:-} == /* ]] || fail 'Live backup requires verify-full TLS, PGSSLROOTCERT and PGPASSFILE. Unset PGPASSWORD.'
  private_file "$PGPASSFILE" && [[ ! "$PGPASSFILE" -ef "$secret" ]] ||
    fail 'Use a separate owned 0600 PostgreSQL password file.'
fi
[[ $(psql -XAtqw -c "select to_regclass('public.matches') is not null and
  to_regclass('footlink_private.control') is not null and
  to_regclass('footlink_private.cases') is not null" 2>/dev/null) == t ]] ||
  fail 'Database connection or FootLink schema check failed.'
work=$(mktemp -d -- "${dest%/*}/.footlink-backup.XXXXXXXX")
cleanup() {
  rm -rf -- "$work"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
gpg_args=(--homedir "$work" --no-options --batch --quiet --no-symkey-cache --no-autostart --pinentry-mode loopback --passphrase-fd 3)
# Exclude delivery material, bearer hashes, leases, ephemeral reservations
# and opt-ins bound to auth rows. Preserve table definitions, ACLs and RLS.
omit=()
for table in push_config push_devices push_jobs alerts alert_preferences mail_budget \
             invites group_links host_game_links host_game_joins trust_opt_ins; do
  omit+=("--exclude-table-data=footlink_private.$table")
done
pg_dump --no-password --format=custom --schema=public --schema=footlink_private \
  --no-publications --no-subscriptions --lock-wait-timeout=10s "${omit[@]}" 2>/dev/null |
  gpg "${gpg_args[@]}" --symmetric --s2k-count 65011712 --cipher-algo AES256 --output "$work/archive" 3<"$secret" 2>/dev/null ||
  fail 'Backup failed. No archive was published.'
# Consume the entire stream before publishing. Never write decrypted SQL.
gpg "${gpg_args[@]}" --decrypt "$work/archive" 3<"$secret" 2>/dev/null |
  pg_restore --no-owner --file=/dev/null 2>/dev/null ||
  fail 'Archive decryption or format check failed.'
ln -T -- "$work/archive" "$dest" || fail 'Could not publish a new archive without overwriting a file.'
printf '%s\n' 'Encrypted application archive created and read back.'
