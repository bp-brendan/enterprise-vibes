#!/usr/bin/env bash
# Permanently delete soft-deleted Code Engine projects left by the deploy tests.
#
# Deleting a Code Engine project (what every test teardown does) only soft-deletes it: for 7 days it stays a
# restorable "reclamation" and still counts toward the account's 20-project Code Engine quota. This script finds
# pending reclamations of Code Engine projects whose names start with one of the test prefixes and reclaims them
# (permanent deletion) through the Resource Controller API.
#
# Usage: IBMCLOUD_API_KEY=... ci/clear-code-engine-reclamations.sh [name-regex]
#   name-regex defaults to the prefixes used in tests/ (ev-pqs-, ev-pcb-, ev-pit-, ev-qs-, ev-con-, ev-upg-).
#   Set DRY_RUN=1 to list without deleting. Needs curl and jq.
set -euo pipefail

name_regex="${1:-^ev-(pqs|pcb|pit|qs|con|upg)-}"
: "${IBMCLOUD_API_KEY:?Set IBMCLOUD_API_KEY}"

rc="https://resource-controller.cloud.ibm.com"
token=$(curl -sSf -X POST "https://iam.cloud.ibm.com/identity/token" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  --data-urlencode "grant_type=urn:ibm:params:oauth:grant-type:apikey" \
  --data-urlencode "apikey=${IBMCLOUD_API_KEY}" | jq -r .access_token)
auth=(-H "Authorization: Bearer ${token}")

reclamations=$(curl -sSf "${auth[@]}" "${rc}/v2/reclamations" |
  jq -r '.resources[] | select(.state == "SCHEDULED") | [.id, .resource_instance_id] | @tsv')

if [ -z "${reclamations}" ]; then
  echo "No pending reclamations."
  exit 0
fi

count=0
while IFS=$'\t' read -r reclamation_id instance_id; do
  instance=$(curl -sS "${auth[@]}" "${rc}/v2/resource_instances/${instance_id}") || continue
  name=$(jq -r '.name // ""' <<<"${instance}")
  crn=$(jq -r '.crn // ""' <<<"${instance}")
  case "${crn}" in *":codeengine:"*) ;; *) continue ;; esac
  if [[ ! "${name}" =~ ${name_regex} ]]; then
    continue
  fi
  if [ "${DRY_RUN:-0}" = 1 ]; then
    echo "Would permanently delete Code Engine project ${name} (reclamation ${reclamation_id})"
  else
    curl -sSf -X POST "${auth[@]}" -H "Content-Type: application/json" -d '{"reason":"deploy-tests cleanup"}' \
      "${rc}/v2/reclamations/${reclamation_id}/actions/reclaim" >/dev/null
    echo "Permanently deleted Code Engine project ${name} (reclamation ${reclamation_id})"
  fi
  count=$((count + 1))
done <<<"${reclamations}"
echo "${count} Code Engine project(s) matched ${name_regex}."
