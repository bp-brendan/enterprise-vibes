#!/usr/bin/env bash
# Decide which CI areas a change touches, so pull requests run only the relevant jobs (docs/ci.md).
# Pushes to main, tags, the nightly schedule and manual runs set every area to true: they catch cross-cuts.
# Writes key=true|false lines to $GITHUB_OUTPUT (or stdout).
set -euo pipefail
out="${GITHUB_OUTPUT:-/dev/stdout}"
areas=(clubhouse workplane broker terraform catalog go docs e2e mcp)

if [ "${GITHUB_EVENT_NAME:-}" != "pull_request" ]; then
  for a in "${areas[@]}"; do echo "$a=true" >> "$out"; done
  echo "Full run (${GITHUB_EVENT_NAME:-local})"
  exit 0
fi

# actions/checkout gives the PR merge commit; its first parent is the base branch.
files="$(git diff --name-only HEAD^1 HEAD)"
echo "Changed files:"
while IFS= read -r f; do echo "  $f"; done <<< "$files"

any() { echo "$files" | grep -Eq "$1"; }
# CI plumbing changes run everything.
if any '^(\.github/workflows/|ci/changed-areas\.sh|ci/node-coverage\.sh|\.pre-commit-config\.yaml)'; then
  for a in "${areas[@]}"; do echo "$a=true" >> "$out"; done
  echo "CI changed: full run"
  exit 0
fi

flag() { if any "$2"; then echo "$1=true" >> "$out"; echo "  $1: yes"; else echo "$1=false" >> "$out"; echo "  $1: no"; fi; }
flag clubhouse '^(app/|ci/check-da-kit\.mjs|modules/watsonx-project/|team-console-app/src/watsonxProject\.js)'
flag workplane '^(team-console-app/|ci/check-da-kit\.mjs|ibm_catalog\.json|solutions/team-console/|modules/team-console-core/|modules/watsonx-project/|app/src/watsonxProject\.js)'
flag broker '^teamspace-broker/'
flag terraform '^(solutions/|modules/|starter-templates/|ci/tftest/|ibm_catalog\.json|\.tflint)'
flag catalog '^(ibm_catalog\.json|solutions/|modules/|ci/validate_catalog\.py|reference-architectures/|assets/)'
flag go '^tests/'
flag docs '(\.md$|^ci/check_links\.py)'
flag e2e '^(app/(src|public)/|team-console-app/(src|public)/|ci/e2e/)'
flag mcp '^(team-console-app/src/|team-console-app/test/mcp-(python-sdk|oauth-python)\.test\.js|ci/mcp/)'
