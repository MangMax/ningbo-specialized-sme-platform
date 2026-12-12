#!/usr/bin/env bash
set -euo pipefail
run_started_at=$(gh api "repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/attempts/$GITHUB_RUN_ATTEMPT" --jq .run_started_at)
unset GH_TOKEN
started=$(date -d "$run_started_at" +%s)
remaining=$(( started + 300 - $(date +%s) ))
echo "Remaining test budget: ${remaining}s" >> "$GITHUB_STEP_SUMMARY"
if [ "$remaining" -le 0 ]; then
  echo '::error::Workflow exceeded its five-minute budget before tests started'
  exit 1
fi
result=0
timeout --signal=TERM --kill-after=5s "${remaining}s" "$@" || result=$?
elapsed=$(( $(date +%s) - started ))
echo "Workflow elapsed after tests: ${elapsed}s (exit ${result})" >> "$GITHUB_STEP_SUMMARY"
if [ "$result" -eq 124 ] || [ "$result" -eq 137 ] || [ "$elapsed" -gt 300 ]; then
  echo '::error::Five-minute test budget exceeded'
  exit 1
fi
exit "$result"
