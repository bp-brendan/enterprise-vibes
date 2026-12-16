#!/bin/sh
# Makes the app's watsonx.ai project when there is none with its name, with the app's trusted profile as Admin.
# The app works without it (only its AI is off), so every problem is a warning and the exit code is always 0.
set -u
HOW="someone with the Manager role on the IBM Cloud Pak for Data service opens $UI/projects, shows all active projects, finds $PROJECT_NAME and chooses Join as admin"
body=$(mktemp) || { echo "WARNING: no temporary file, so the watsonx.ai project wasn't checked. The rest of the deployment isn't affected."; exit 0; }
trap 'rm -f "$body"' EXIT

done_() { echo "$1"; exit 0; }
warn() { done_ "WARNING: $1 The rest of the deployment isn't affected."; }
# The answer's reason, for an error only: other answers can hold keys.
reason() { tr -d '\n' < "$body" | cut -c 1-400; }
# call <seconds> <method> <path> [json]: sets code and failed (curl's exit code). The token goes over stdin.
call() {
  if [ $# -gt 3 ]; then set -- "$1" "$2" "$3" --data "$4"; fi
  seconds=$1 method=$2 path=$3
  shift 3
  failed=0
  code=$(printf 'header = "Authorization: %s"\n' "$IAM_TOKEN" | curl -sS -K - --connect-timeout 10 -m "$seconds" -o "$body" \
    -w '%{http_code}' -X "$method" "$API$path" -H 'Content-Type: application/json' "$@") || failed=$?
}

# An earlier release's project has the app as Editor only: it may use the project, but not delete it or add its owner. When
# this deploy has the identity that made the project, or another Admin of it, make the app an Admin too.
use_existing() {
  there="The watsonx.ai project $PROJECT_NAME is there already"
  bookmark='' id='' page=0
  PATH="$PATH:/tmp" # where IBM's watsonx-ai module puts jq when there is none
  command -v jq > /dev/null 2>&1 || done_ "$there."
  while [ "$page" -lt 10 ]; do
    page=$((page + 1))
    call 30 GET "/v2/projects?limit=100${bookmark:+&bookmark=$bookmark}"
    [ "$code" = 200 ] || break
    id=$(jq -r --arg name "$PROJECT_NAME" 'first(.resources[]? | select(.entity.name == $name) | .metadata.guid) // empty' "$body" 2> /dev/null)
    bookmark=$(jq -r '.bookmark // empty | @uri' "$body" 2> /dev/null)
    if [ -n "$id" ] || [ -z "$bookmark" ]; then break; fi
  done
  [ -n "$id" ] || done_ "$there. This deploy's identity isn't a member of it, so the app's role in it stays as it is."
  call 30 GET "/v2/projects/$id/members"
  role=$(jq -r --arg id "$PROFILE_ID" 'first(.members[]? | select(.id == $id or .user_name == $id) | .role) // "none"' "$body" 2> /dev/null)
  case "$code/$role" in
    200/admin) done_ "$there, with the app as Admin." ;;
    200/none) call 30 POST "/v2/projects/$id/members" "$MEMBERS" ;;
    200/*) call 30 PATCH "/v2/projects/$id/members" "$MEMBER_UPDATE" ;;
    *) done_ "$there." ;;
  esac
  case "$code" in
    2*) done_ "$there. The app is now an Admin of it, so it can add the owner and delete it when asked." ;;
    *) done_ "$there. The app couldn't be made an Admin of it (HTTP $code: $(reason)), so its role stays as it is." ;;
  esac
}

for attempt in 1 2 3; do
  call 90 POST '/transactional/v2/projects?verify_unique_name=true' "$PROJECT"
  # Tried again only when nothing can have been made: too many requests, or no connection.
  case "$code/$failed" in 429/* | */6 | */7) [ "$attempt" = 3 ] || sleep 15 ;; *) break ;; esac
done
case "$code" in
  2*) ;;
  400)
    if reason | grep -qiE 'unique|already|exist|duplicate'; then use_existing; fi
    warn "No watsonx.ai project was made (HTTP 400: $(reason)). If $PROJECT_NAME is there already, that's fine; otherwise the app's AI is off."
    ;;
  401 | 403) warn "No watsonx.ai project was made, so the app's AI is off: the deploying identity may not (HTTP $code: $(reason)). It needs Administrator and Manager on the Object Storage instance. Then deploy again." ;;
  *) warn "watsonx didn't confirm the project $PROJECT_NAME (HTTP $code), so the app's AI may be off. Deploy again. If the AI stays off then: $HOW, and deletes it. The next deploy makes a new one." ;;
esac

id=$(grep -oE 'projects/[0-9a-f]{8}-[0-9a-f-]{27}' "$body" | head -n 1 | cut -d / -f 2)
[ -n "$id" ] || warn "The watsonx.ai project $PROJECT_NAME was made, but not connected to the app: the answer had no ID. To repair it, $HOW, and adds the trusted profile $PROFILE_NAME as Admin."

for attempt in 1 2 3 4 5 6; do
  call 30 POST "/v2/projects/$id/members" "$MEMBERS"
  case "$code" in 2* | 409) done_ "The watsonx.ai project $PROJECT_NAME is ready." ;; esac
  why="HTTP $code: $(reason)"
  [ "$attempt" = 6 ] || sleep 15 # a new profile may not be known there yet
done
# Nobody who stays could use or delete it, and its name would be taken: remove it, so the next deploy starts afresh.
call 90 DELETE "/transactional/v2/projects/$id"
case "$code" in
  2* | 404) warn "The app couldn't be added to its new watsonx.ai project ($why), so the project was removed again and the app's AI is off. Deploy again to retry." ;;
  *) warn "The app couldn't be added to its new watsonx.ai project $PROJECT_NAME ($why), so its AI is off. To repair it, $HOW, and adds the trusted profile $PROFILE_NAME as Admin." ;;
esac
