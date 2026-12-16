#!/usr/bin/env bash
# Updating a deployment whose Terraform state still has the watsonx.ai project (Clubhouse before v2.5.2, Workplane before the
# release after v2.8.5) must forget it, and never delete or replace it. Run in a solution folder after flavor_tests.py.
set -euo pipefail
log=$(mktemp)
trap 'rm -f "$log"' EXIT
terraform init -backend=false -input=false -test-directory=tftest-upgrade > "$log" || { cat "$log"; exit 1; }
terraform test -no-color -verbose -test-directory=tftest-upgrade > "$log" || { cat "$log"; exit 1; }
if ! grep -q 'restapi_object.watsonx_project_released will no longer be managed by Terraform, but will not be destroyed' "$log"; then
  echo "The plan doesn't forget the watsonx.ai project:"; grep -n 'restapi_object' "$log" || true; exit 1
fi
if grep -E 'restapi_object\.[a-z_]+.* (will|must) be (destroyed|replaced)' "$log"; then echo "The plan touches the watsonx.ai project."; exit 1; fi
# The app goes on with the ID it used, so its AI doesn't depend on finding the project after the update.
if ! grep -A 3 'name *= "WATSONX_KNOWN_PROJECT_ID"' "$log" | grep -q 'value *= "b2549f22-7565-4193-9434-9b77e15757cc"'; then
  echo "The app doesn't get the project ID it used before:"; grep -A 3 'WATSONX_KNOWN_PROJECT_ID' "$log" || true; exit 1
fi
echo "Upgrade: the app keeps its project ID, and the watsonx.ai project leaves Terraform's state and is left as it is."
