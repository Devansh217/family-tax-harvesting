#!/usr/bin/env bash
# PreToolUse guard: keeps Claude out of real family data (see .gitignore and docs/GUARDRAILS.md).
# Blocks with exit 2; the message goes back to Claude.
input=$(cat)
text=$(printf '%s' "$input" | jq -r '.tool_input | [.file_path, .notebook_path, .path, .pattern, .glob, .command] | map(select(. != null)) | join("\n")')
[ -z "$text" ] && exit 0

# Test fixtures may hold made-up statements; strip those paths before checking.
text=$(printf '%s' "$text" | sed -E 's#[^[:space:]"'\'']*/fixtures/[^[:space:]"'\'']*##g')

if printf '%s' "$text" | grep -qiE 'data/private|(^|[[:space:]"'\''=/])notes/|harvesting-backup-|(^|[[:space:]"'\''=/])\.env([.[:space:]"'\'']|$)|\.(csv|pdf|xlsx|xls|age|dump)([[:space:]"'\'')]|$)'; then
  echo "Blocked by .claude/hooks/private-guard.sh: this touches real family data (data/private, notes/, backups, .env, or a statement file). Use 'npm run check:private' for a privacy-safe summary, or ask the founder." >&2
  exit 2
fi
exit 0
