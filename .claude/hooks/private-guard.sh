#!/usr/bin/env bash
# PreToolUse guard: keeps Claude out of real family data (see .gitignore and docs/GUARDRAILS.md).
# Blocks with exit 2; the message goes back to Claude. Fails closed: if the call can't be read, it is blocked.
input=$(cat)
command -v jq >/dev/null || { echo "private-guard: jq is not installed, so every call is blocked. Install jq (brew install jq)." >&2; exit 2; }
text=$(printf '%s' "$input" | jq -r '.tool_input | [.file_path, .notebook_path, .path, .pattern, .glob, .command, (.type // empty | "*." + .)] | map(select(. != null)) | join("\n")') \
  || { echo "private-guard: could not read the tool call, so it is blocked." >&2; exit 2; }
[ -z "$text" ] && exit 0

# Test fixtures may hold made-up statements; strip those paths before checking (never when ".." could climb out).
case $text in
  *..*) ;;
  *) text=$(printf '%s' "$text" | sed -E 's#[^[:space:]"'\'']*/fixtures/[^[:space:]"'\'']*##g') ;;
esac

if printf '%s' "$text" | grep -qiE 'data/private|(^|[[:space:]"'\''=/])notes/|harvesting-backup-|(^|[[:space:]"'\''=/])\.env([^[:alnum:]]|$)|\.\{?([[:alnum:]]+,)*(csv|pdf|xlsx|xls|age|dump)([^[:alnum:]]|$)'; then
  echo "Blocked by .claude/hooks/private-guard.sh: this touches real family data (data/private, notes/, backups, .env, or a statement file). Use 'npm run check:private' for a privacy-safe summary, or ask the founder." >&2
  exit 2
fi
exit 0
