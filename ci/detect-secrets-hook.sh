#!/usr/bin/env bash
# pre-commit entry for IBM detect-secrets (.pre-commit-config.yaml). Same check, without line-number churn.
#
# detect-secrets-hook matches findings to .secrets.baseline by file and hashed secret, not by line, so a new or
# unaudited secret still fails here exactly as before. But when only line numbers moved (someone edited a file
# above a known false positive), the stock hook rewrites the baseline and exits 3, which fails pre-commit in CI
# on almost every PR. This wrapper runs the hook against a temporary copy of the baseline, so the real file is
# never rewritten, and treats exit 3 ("no new secrets; baseline only needed a refresh") as a pass.
# Refresh the stored line numbers whenever you like with ci/secrets-baseline.sh (docs/ci.md).
set -uo pipefail
args=()
baseline=""
while [ $# -gt 0 ]; do
  case "$1" in
    --baseline) baseline="$2"; shift 2 ;;
    *) args+=("$1"); shift ;;
  esac
done
if [ -z "$baseline" ]; then exec detect-secrets-hook "${args[@]}"; fi
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
cp "$baseline" "$tmp/baseline.json"
detect-secrets-hook --baseline "$tmp/baseline.json" "${args[@]}" > "$tmp/out.txt" 2>&1
status=$?
if [ "$status" -eq 3 ]; then
  echo "detect-secrets: no new secrets (stored line numbers in $baseline are stale; ci/secrets-baseline.sh refreshes them)."
  exit 0
fi
cat "$tmp/out.txt"
exit "$status"
