#!/bin/sh
# Encrypted logical backup of the NexusLife database. Run by the operator, not the app.
# Needs: pg_dump (major version >= the server's), gpg 2.x (OpenPGP symmetric AES-256 with integrity check, MDC). Secrets are read from FILES, never argv or logs.
#   DB_URL_FILE   file holding a direct (non-pooled) read-only connection string
#   PASS_FILE     file holding the backup passphrase (kept apart from Render, Neon and this repo)
#   OUT_DIR       directory outside the repository (default ./backups)
set -eu
: "${DB_URL_FILE:?}" "${PASS_FILE:?}"
OUT_DIR="${OUT_DIR:-./backups}"; umask 077; mkdir -p "$OUT_DIR"
TMP=$(mktemp); trap 'rm -f "$TMP"' EXIT
STAMP=$(date -u +%Y%m%dT%H%M%SZ); OUT="$OUT_DIR/nexuslife-$STAMP.dump.enc"
pg_dump --format=custom --no-owner --no-privileges -f "$TMP" "$(cat "$DB_URL_FILE")"
[ -s "$TMP" ] || { echo "empty dump, aborting" >&2; exit 1; }
pg_restore --list "$TMP" | grep -q 'TABLE DATA.*documents' || { echo "dump lacks documents table, aborting" >&2; exit 1; }
gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-file "$PASS_FILE" --symmetric --cipher-algo AES256 --s2k-mode 3 --s2k-digest-algo SHA512 --s2k-count 65011712 --compress-algo none --force-mdc -o "$OUT" "$TMP"
( cd "$OUT_DIR" && sha256sum "$(basename "$OUT")" > "$(basename "$OUT").sha256" ); echo "wrote $OUT"
