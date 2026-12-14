#!/usr/bin/env bash
# Refresh .secrets.baseline deterministically: rescan with the same plugins and exclusions as the pre-commit hook,
# keeping every existing audit decision (is_secret). Run from the repo root after adding a new false positive
# (and audit it: detect-secrets audit .secrets.baseline), or to update stale line numbers. Uses the pre-commit
# hook's own detect-secrets install, so the version always matches CI.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
pre-commit install-hooks >/dev/null
bin=""
while IFS= read -r candidate; do
  if "$candidate" --version 2>/dev/null | grep -q '+ibm'; then bin="$candidate"; break; fi
done < <(find "${PRE_COMMIT_HOME:-$HOME/.cache/pre-commit}" -path '*py_env-*/bin/detect-secrets' -type f 2>/dev/null)
if [ -z "$bin" ]; then echo "IBM detect-secrets not found; run: pre-commit install-hooks" >&2; exit 1; fi
"$bin" scan --update .secrets.baseline --use-all-plugins \
  --exclude-files '(go\.sum|^\.git/|^\.secrets\.baseline$|^app/public/_carbon/|(^|/)da-kit\.json$|(^|/)package-lock\.json$|(^|/)node_modules/)'
# generated_at changes on every scan; keep it out of diffs.
python3 - <<'PY'
import json
p = ".secrets.baseline"
b = json.load(open(p))
b["generated_at"] = "1970-01-01T00:00:00Z"
open(p, "w").write(json.dumps(b, indent=2, sort_keys=True) + "\n")
PY
echo "Updated .secrets.baseline; review with: git diff .secrets.baseline"
