#!/bin/sh
# Synthetic end-to-end drill. Needs a throwaway PostgreSQL superuser URL (never production):
#   SCRATCH_ADMIN_URL=postgresql://postgres@/postgres?host=/tmp/pgdrill  (database part is replaced)
set -u
: "${SCRATCH_ADMIN_URL:?}"; D=$(mktemp -d); trap 'rm -rf "$D"' EXIT; cd "$(dirname "$0")/.."
base=${SCRATCH_ADMIN_URL%%\?*}; base=${base%/*}; qs=${SCRATCH_ADMIN_URL#*\?}
url() { echo "$base/$1?$qs"; }
fail=0; ok() { echo "PASS $1"; }; bad() { echo "FAIL $1"; fail=1; }
psql "$SCRATCH_ADMIN_URL" -qc "DROP DATABASE IF EXISTS drill_src" -c "DROP DATABASE IF EXISTS drill_dst" -c "CREATE DATABASE drill_src" -c "CREATE DATABASE drill_dst" 2>/dev/null
node -e "import('./src/pgStore.js').then(m=>console.log(m.SCHEMA_SQL))" > "$D/schema.sql"
psql "$(url drill_src)" -q -f "$D/schema.sql" -c "INSERT INTO documents(collection,id,doc) SELECT 'events','e'||g, jsonb_build_object('n',g) FROM generate_series(1,500) g"
url drill_src > "$D/src"; url drill_dst > "$D/dst"; head -c 24 /dev/urandom | base64 > "$D/pass"; echo wrong > "$D/bad"; echo "$(url nodb)" > "$D/nodb"
DB_URL_FILE=$D/src PASS_FILE=$D/pass OUT_DIR=$D/o sh scripts/backup.sh >/dev/null && ok "backup written" || bad "backup"
F=$(ls "$D"/o/*.enc)
q="SELECT count(*)||' '||md5(string_agg(collection||id||doc::text,',' ORDER BY collection,id)) FROM documents"
BACKUP_FILE=$F PASS_FILE=$D/pass TARGET_URL_FILE=$D/dst sh scripts/restore-check.sh >/dev/null 2>&1 && [ "$(psql "$(cat $D/src)" -Atc "$q")" = "$(psql "$(cat $D/dst)" -Atc "$q")" ] && ok "restore matches source (500 rows, md5)" || bad "restore"
BACKUP_FILE=$F PASS_FILE=$D/bad sh scripts/restore-check.sh >/dev/null 2>&1 && bad "wrong passphrase accepted" || ok "wrong passphrase rejected"
# hostile tamper: modify archive, recompute sidecar, restore must still be rejected before touching the target
psql "$(url drill_dst)" -qc "DROP TABLE documents" 2>/dev/null
T=$D/t.dump.enc; cp "$F" "$T"; printf 'X' | dd of="$T" bs=1 seek=3000 conv=notrunc 2>/dev/null; (cd $D && sha256sum t.dump.enc > t.dump.enc.sha256)
BACKUP_FILE=$T PASS_FILE=$D/pass TARGET_URL_FILE=$D/dst sh scripts/restore-check.sh >/dev/null 2>&1 && bad "tampered+recomputed accepted" || ok "tampered archive with recomputed sidecar rejected"
[ "$(psql "$(cat $D/dst)" -Atc "select count(*) from information_schema.tables where table_name='documents'")" = 0 ] && ok "target untouched after rejection" || bad "target modified"
# truncation with recomputed sidecar
head -c 4000 "$F" > "$T"; (cd $D && sha256sum t.dump.enc > t.dump.enc.sha256)
BACKUP_FILE=$T PASS_FILE=$D/pass TARGET_URL_FILE=$D/dst sh scripts/restore-check.sh >/dev/null 2>&1 && bad "truncated accepted" || ok "truncated archive rejected"
# bit flip at several offsets
n=0; r=0; for off in 100 700 2000 5000; do cp "$F" "$T"; printf '\377' | dd of="$T" bs=1 seek=$off conv=notrunc 2>/dev/null; (cd $D && sha256sum t.dump.enc > t.dump.enc.sha256); n=$((n+1)); BACKUP_FILE=$T PASS_FILE=$D/pass sh scripts/restore-check.sh >/dev/null 2>&1 || r=$((r+1)); done
[ $n = $r ] && ok "all $n single-byte modifications rejected" || bad "byte flips rejected $r of $n"
DB_URL_FILE=$D/nodb PASS_FILE=$D/pass OUT_DIR=$D/o2 sh scripts/backup.sh >/dev/null 2>&1; [ $? != 0 ] && [ -z "$(ls $D/o2 2>/dev/null)" ] && ok "bad DB URL aborts, no file" || bad "bad URL"
psql "$SCRATCH_ADMIN_URL" -qc "DROP DATABASE drill_src" -c "DROP DATABASE drill_dst" 2>/dev/null; exit $fail
