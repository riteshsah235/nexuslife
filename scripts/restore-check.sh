#!/bin/sh
# Decrypt a backup and verify it is a readable archive; optionally restore into a SCRATCH database.
#   BACKUP_FILE, PASS_FILE required. TARGET_URL_FILE optional: a scratch/branch database, never production.
set -eu
: "${BACKUP_FILE:?}" "${PASS_FILE:?}"; umask 077
( cd "$(dirname "$BACKUP_FILE")" && sha256sum -c "$(basename "$BACKUP_FILE").sha256" )
TMP=$(mktemp); trap 'rm -f "$TMP"' EXIT
rm -f "$TMP"; gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-file "$PASS_FILE" --decrypt -o "$TMP" "$BACKUP_FILE" || { rm -f "$TMP"; echo "decryption or integrity check failed, nothing restored" >&2; exit 1; }
pg_restore --list "$TMP" | grep -q 'TABLE DATA.*documents' && echo "archive readable, documents table present"
if [ -n "${TARGET_URL_FILE:-}" ]; then pg_restore --no-owner --clean --if-exists -d "$(cat "$TARGET_URL_FILE")" "$TMP"; echo restored to scratch target; fi
