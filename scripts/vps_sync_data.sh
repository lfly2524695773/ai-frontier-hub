#!/usr/bin/env bash
# Zero-dependency atomic JSON sync script for Debian/Ubuntu VPS.
# Synchronizes both data.json and daily_skills.json independently so a single
# failure never blocks or corrupts the other dataset.
# Only relies on system tools: curl, mkdir, mktemp, chmod, mv, grep, stat, python3 (plus rm/date).
#
# Configuration via environment variables or editing defaults below:
#   RAW_URL             GitHub raw URL to web/public/data/data.json
#   TARGET_FILE         Local static path for data.json
#   SKILLS_RAW_URL      GitHub raw URL to web/public/data/daily_skills.json
#   SKILLS_TARGET_FILE  Local static path for daily_skills.json
#   GITHUB_TOKEN_FILE   Optional path to a chmod 600 file containing a
#                       Fine-grained PAT (required only for Private repos;
#                       leave empty for Public repos)

set -euo pipefail
umask 022

RAW_URL="${RAW_URL:-https://raw.githubusercontent.com/lfly2524695773/ai-frontier-hub/main/web/public/data/data.json}"
TARGET_FILE="${TARGET_FILE:-/var/www/node.lfly520.top/data/data.json}"
SKILLS_RAW_URL="${SKILLS_RAW_URL:-https://raw.githubusercontent.com/lfly2524695773/ai-frontier-hub/main/web/public/data/daily_skills.json}"
SKILLS_TARGET_FILE="${SKILLS_TARGET_FILE:-/var/www/node.lfly520.top/data/daily_skills.json}"
GITHUB_TOKEN_FILE="${GITHUB_TOKEN_FILE:-}"

TMP_FILES=()

log() {
  printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"
}

warn() {
  log "ERROR: $*" >&2
}

cleanup() {
  local f
  for f in "${TMP_FILES[@]:-}"; do
    [[ -n "$f" ]] && rm -f "$f"
  done
}
trap cleanup EXIT

GITHUB_TOKEN=""
if [[ -n "$GITHUB_TOKEN_FILE" ]]; then
  if [[ ! -f "$GITHUB_TOKEN_FILE" || ! -r "$GITHUB_TOKEN_FILE" ]]; then
    warn "GITHUB_TOKEN_FILE does not exist or is not readable: $GITHUB_TOKEN_FILE"
    exit 1
  fi

  TOKEN_PERM="$(stat -c '%a' "$GITHUB_TOKEN_FILE")"
  if [[ "$TOKEN_PERM" != "600" && "$TOKEN_PERM" != "400" ]]; then
    warn "Insecure permissions ($TOKEN_PERM) on $GITHUB_TOKEN_FILE; run: chmod 600 $GITHUB_TOKEN_FILE"
    exit 1
  fi

  IFS= read -r GITHUB_TOKEN < "$GITHUB_TOKEN_FILE" || true
  GITHUB_TOKEN="${GITHUB_TOKEN%$'\r'}"
  GITHUB_TOKEN="${GITHUB_TOKEN#"${GITHUB_TOKEN%%[![:space:]]*}"}"
  GITHUB_TOKEN="${GITHUB_TOKEN%"${GITHUB_TOKEN##*[![:space:]]}"}"

  if [[ -z "$GITHUB_TOKEN" ]]; then
    warn "GITHUB_TOKEN_FILE is empty: $GITHUB_TOKEN_FILE"
    exit 1
  fi
fi

sync_json_file() {
  local label="$1"
  local url="$2"
  local target="$3"
  local required_key="$4"

  local target_dir="${target%/*}"
  if [[ -z "$target_dir" || "$target_dir" == "$target" ]]; then
    target_dir="."
  fi
  mkdir -p "$target_dir"

  local tmp_file
  tmp_file="$(mktemp "${target}.tmp.XXXXXX")"
  TMP_FILES+=("$tmp_file")

  local curl_opts=(-fsSL --retry 3 --max-time 30 -o "$tmp_file")

  if [[ -n "$GITHUB_TOKEN" ]]; then
    log "Downloading ${label} (authenticated) from ${url}"
    # Pass Authorization header via stdin (-K -) to avoid leaking the token in process args
    if ! printf 'header = "Authorization: Bearer %s"\n' "$GITHUB_TOKEN" | curl "${curl_opts[@]}" -K - "$url"; then
      warn "[${label}] curl download failed (authenticated); existing ${target} left untouched."
      rm -f "$tmp_file"
      return 1
    fi
  else
    log "Downloading ${label} from ${url}"
    if ! curl "${curl_opts[@]}" "$url"; then
      warn "[${label}] curl download failed; existing ${target} left untouched."
      rm -f "$tmp_file"
      return 1
    fi
  fi

  if [[ ! -s "$tmp_file" ]]; then
    warn "[${label}] Downloaded file is empty; aborting to preserve existing ${target}."
    rm -f "$tmp_file"
    return 1
  fi

  local file_size
  file_size="$(stat -c '%s' "$tmp_file")"
  if [[ "$file_size" -le 0 ]]; then
    warn "[${label}] Downloaded file size is invalid (${file_size} bytes); aborting."
    rm -f "$tmp_file"
    return 1
  fi

  if grep -qiE '<!doctype[[:space:]]+html|<html' "$tmp_file"; then
    warn "[${label}] Downloaded content looks like HTML (404 or rate-limit page); aborting."
    rm -f "$tmp_file"
    return 1
  fi

  if command -v python3 >/dev/null 2>&1; then
    if ! python3 -m json.tool "$tmp_file" >/dev/null 2>&1; then
      warn "[${label}] Downloaded file is not valid JSON (python3 -m json.tool failed); aborting to preserve existing ${target}."
      rm -f "$tmp_file"
      return 1
    fi
  else
    warn "[${label}] python3 not found; skipping full JSON syntax validation."
  fi

  if ! grep -q "\"${required_key}\"[[:space:]]*:" "$tmp_file"; then
    warn "[${label}] Downloaded file does not contain required \"${required_key}\" JSON field; aborting."
    rm -f "$tmp_file"
    return 1
  fi

  chmod 644 "$tmp_file"
  mv -f "$tmp_file" "$target"
  log "Successfully updated ${target} (${file_size} bytes)."
  return 0
}

FAIL_COUNT=0

if ! sync_json_file "data.json" "$RAW_URL" "$TARGET_FILE" "items"; then
  FAIL_COUNT=$((FAIL_COUNT + 1))
fi

if ! sync_json_file "daily_skills.json" "$SKILLS_RAW_URL" "$SKILLS_TARGET_FILE" "daily_logs"; then
  FAIL_COUNT=$((FAIL_COUNT + 1))
fi

if [[ "$FAIL_COUNT" -gt 0 ]]; then
  warn "Sync completed with ${FAIL_COUNT} failed file(s)."
  exit 1
fi

log "All datasets synchronized cleanly."
