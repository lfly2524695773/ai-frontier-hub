#!/usr/bin/env bash
# Zero-dependency atomic data.json pull script for Debian/Ubuntu VPS.
# Only relies on system tools: curl, mkdir, mv, grep, stat (plus rm/date).
#
# Configuration via environment variables or editing defaults below:
#   RAW_URL            GitHub raw URL to web/public/data/data.json
#   TARGET_FILE        Local Nginx/Caddy static data.json path
#   GITHUB_TOKEN_FILE  Optional path to a chmod 600 file containing a
#                      Fine-grained PAT (required only for Private repos;
#                      leave empty for Public repos)

set -euo pipefail
umask 022

RAW_URL="${RAW_URL:-https://raw.githubusercontent.com/lfly2524695773/ai-frontier-hub/main/web/public/data/data.json}"
TARGET_FILE="${TARGET_FILE:-/var/www/node.lfly520.top/data/data.json}"
GITHUB_TOKEN_FILE="${GITHUB_TOKEN_FILE:-}"

log() {
  printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"
}

fail() {
  log "ERROR: $*" >&2
  exit 1
}

TARGET_DIR="${TARGET_FILE%/*}"
if [[ -z "$TARGET_DIR" || "$TARGET_DIR" == "$TARGET_FILE" ]]; then
  TARGET_DIR="."
fi
TMP_FILE="${TARGET_FILE}.tmp"

cleanup() {
  rm -f "$TMP_FILE"
}
trap cleanup EXIT

mkdir -p "$TARGET_DIR"

CURL_OPTS=(-fsSL --retry 3 --max-time 30 -o "$TMP_FILE")

if [[ -n "$GITHUB_TOKEN_FILE" ]]; then
  if [[ ! -f "$GITHUB_TOKEN_FILE" || ! -r "$GITHUB_TOKEN_FILE" ]]; then
    fail "GITHUB_TOKEN_FILE does not exist or is not readable: $GITHUB_TOKEN_FILE"
  fi

  TOKEN_PERM="$(stat -c '%a' "$GITHUB_TOKEN_FILE")"
  if [[ "$TOKEN_PERM" != "600" && "$TOKEN_PERM" != "400" ]]; then
    fail "Insecure permissions ($TOKEN_PERM) on $GITHUB_TOKEN_FILE; run: chmod 600 $GITHUB_TOKEN_FILE"
  fi

  IFS= read -r GITHUB_TOKEN < "$GITHUB_TOKEN_FILE" || true
  GITHUB_TOKEN="${GITHUB_TOKEN%$'\r'}"
  GITHUB_TOKEN="${GITHUB_TOKEN#"${GITHUB_TOKEN%%[![:space:]]*}"}"
  GITHUB_TOKEN="${GITHUB_TOKEN%"${GITHUB_TOKEN##*[![:space:]]}"}"

  if [[ -z "$GITHUB_TOKEN" ]]; then
    fail "GITHUB_TOKEN_FILE is empty: $GITHUB_TOKEN_FILE"
  fi

  # Pass Authorization header via stdin (-K -) to avoid leaking the token in process args
  log "Downloading data.json (authenticated) from $RAW_URL"
  if ! printf 'header = "Authorization: Bearer %s"\n' "$GITHUB_TOKEN" | curl "${CURL_OPTS[@]}" -K - "$RAW_URL"; then
    fail "curl download failed (authenticated); existing $TARGET_FILE left untouched."
  fi
else
  log "Downloading data.json from $RAW_URL"
  if ! curl "${CURL_OPTS[@]}" "$RAW_URL"; then
    fail "curl download failed; existing $TARGET_FILE left untouched."
  fi
fi

# Validate downloaded file before atomic replacement
if [[ ! -s "$TMP_FILE" ]]; then
  fail "Downloaded file is empty; aborting to preserve existing $TARGET_FILE."
fi

FILE_SIZE="$(stat -c '%s' "$TMP_FILE")"
if [[ "$FILE_SIZE" -le 0 ]]; then
  fail "Downloaded file size is invalid (${FILE_SIZE} bytes); aborting."
fi

if grep -qiE '<!doctype[[:space:]]+html|<html' "$TMP_FILE"; then
  fail "Downloaded content looks like HTML (404 or rate-limit page); aborting."
fi

if ! grep -q '"items"[[:space:]]*:' "$TMP_FILE"; then
  fail "Downloaded file does not contain required \"items\" JSON field; aborting."
fi

mv -f "$TMP_FILE" "$TARGET_FILE"
log "Successfully updated $TARGET_FILE (${FILE_SIZE} bytes)."
