#!/usr/bin/env bash
# Run a zero-dependency Node.js test suite with Node's built-in coverage and fail on a big drop.
#   ci/node-coverage.sh <dir> <min-lines%> <min-branches%> <min-functions%>
# The floors sit a few points under the measured numbers (docs/ci.md); raise them as coverage grows.
set -euo pipefail
dir="$1"; lines="$2"; branches="$3"; funcs="$4"
cd "$dir"
out="$(mktemp)"
status=0
node --disable-warning=ExperimentalWarning --test --test-timeout=180000 --test-reporter=spec \
  --experimental-test-coverage --test-coverage-exclude='test/**' \
  --test-coverage-lines="$lines" --test-coverage-branches="$branches" --test-coverage-functions="$funcs" \
  test/*.test.js 2>&1 | tee "$out" || status=$?
total="$(grep -E 'all files' "$out" | tail -1 | tr -s ' ' || true)"
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  {
    echo "### Coverage: $dir"
    echo ""
    echo "| | lines % | branches % | functions % |"
    echo "| --- | --- | --- | --- |"
    echo "$total" | awk -F'|' '{gsub(/[ ℹ#]/,"",$2); gsub(/ /,"",$3); gsub(/ /,"",$4); printf "| measured | %s | %s | %s |\n", $2, $3, $4}'
    echo "| floor | $lines | $branches | $funcs |"
    echo ""
    echo "<details><summary>Per-file coverage</summary>"
    echo ""
    echo '```'
    sed -n '/start of coverage report/,/end of coverage report/p' "$out" | sed 's/^ℹ //; s/^# //'
    echo '```'
    echo "</details>"
    grep -E '^(ℹ|#) (tests|pass|fail) ' "$out" | sed 's/^/    /' || true
  } >> "$GITHUB_STEP_SUMMARY"
fi
exit "$status"
