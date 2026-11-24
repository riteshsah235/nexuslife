#!/bin/sh
# Decrypt a backup and verify it is a readable archive; optionally restore into a SCRATCH database.
#   BACKUP_FILE, PASS_FILE required. TARGET_URL_FILE optional: a scratch/branch database, never production.
set -eu
: "${BACKUP_FILE:?}" "${PASS_FILE:?}"; umask 077
( cd "$(dirname "$BACKUP_FILE")" && sha256sum -c "$(basename "$BACKUP_FILE").sha256" )
TMP=$(mktemp); trap 'rm -f "$TMP"' EXIT
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass file:"$PASS_FILE" -in "$BACKUP_FILE" -out "$TMP"
pg_restore --list "$TMP" | grep -q 'TABLE DATA.*documents' && echo "archive readable, documents table present"
if [ -n "${TARGET_URL_FILE:-}" ]; then pg_restore --no-owner --clean --if-exists -d "$(cat "$TARGET_URL_FILE")" "$TMP"; echo restored to scratch target; fi
