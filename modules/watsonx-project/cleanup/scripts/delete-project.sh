#!/bin/sh
# On an undeploy: deletes the watsonx.ai project this deployment made, when that's certain to be right and watsonx lets it.
# Otherwise the project stays. The exit code is always 0, and one line says what happened.
#
# It acts as the identity that undeploys. That one made the project, so it's an Admin of it, unless someone else did the
# first deploy. The app's trusted profile is an Admin too, but only the app's own containers can act as it, and those may
# be asleep or broken during an undeploy.
set -u
DOCS="https://github.com/bp-brendan/enterprise-vibes/blob/main/docs/undeploy.md#delete-an-ai-project-the-studio-cant-delete"
BY_HAND="To delete it, an Admin of the project opens $UI/projects. Nobody is one? See $DOCS"

done_() { echo "$1"; exit 0; }
stays() { done_ "The watsonx.ai project $PROJECT_NAME stays: $1. The undeploy isn't affected, and the project costs nothing by itself. $BY_HAND"; }

[ "${MANAGED:-}" = true ] || done_ "This deployment has no watsonx.ai project of its own to delete."

# A folder only this run can read: answers can hold storage keys.
tmp=$(mktemp -d) || stays "there is no temporary folder here"
trap 'rm -rf "$tmp"' EXIT
body="$tmp/body"
END=$(($(date +%s) + 180)) # no new try after three minutes

# The answer's reason, for a refused delete only: other answers can hold keys.
reason() { tr -d '\n' < "$body" | cut -c 1-400; }
# call <seconds> <method> <path> [json]: sets code. The token goes over stdin.
call() {
  if [ $# -gt 3 ]; then set -- "$1" "$2" "$3" --data "$4"; fi
  seconds=$1 method=$2 path=$3
  shift 3
  : > "$body"
  code=$(printf 'header = "Authorization: Bearer %s"\n' "$token" | curl -sS -K - --connect-timeout 10 -m "$seconds" -o "$body" \
    -w '%{http_code}' -X "$method" "$API$path" -H 'Content-Type: application/json' "$@" 2> /dev/null) || code=000
}
# A question changes nothing, so it's asked once more when watsonx is busy or doesn't answer.
ask() {
  call 15 "$@"
  case "$code" in 429 | 5* | 000) sleep 5 && call 15 "$@" ;; esac
}

# IBM Cloud Schematics has jq. Elsewhere it's needed too: nothing is deleted on an answer that can't be read.
jq=$(command -v jq) || stays "this undeploy has no jq, so it can't check which project is the right one"

# The undeploying identity's credential, from where IBM's Terraform provider takes it too: this solution's own input, an API
# key in the environment, or the IAM token IBM Cloud Schematics sets. Only letters, digits and . _ - belong in one.
plain() { case "$1" in '' | *[!A-Za-z0-9._-]*) return 1 ;; esac; }
GRANT=urn:ibm:params:oauth:grant-type:apikey # pragma: allowlist secret
key_config() { printf 'data-urlencode = "grant_type=%s"\ndata-urlencode = "apikey=%s"\n' "$GRANT" "$1"; } # for curl's stdin # pragma: allowlist secret
token=''
for key in "${TF_VAR_ibmcloud_api_key:-}" "${IC_API_KEY:-}" "${IBMCLOUD_API_KEY:-}"; do # pragma: allowlist secret
  plain "$key" || continue
  key_config "$key" | curl -sS -K - --connect-timeout 10 -m 15 -o "$body" \
    https://iam.cloud.ibm.com/identity/token > /dev/null 2>&1 \
    && token=$("$jq" -r '.access_token // empty' "$body" 2> /dev/null)
  break
done
for t in "${IC_IAM_TOKEN:-}" "${IBMCLOUD_IAM_TOKEN:-}"; do
  [ -z "$token" ] || break
  t=${t#[Bb]earer }
  if plain "$t"; then token=$t; fi
done
plain "$token" || stays "this undeploy has no IBM Cloud credential a script can use"

# Which project? The one an earlier release recorded, and any with exactly this name on this deployment's storage. Together
# that has to be one, and the whole list has to be read to know.
: > "$tmp/ids"
if [ -n "${KNOWN_PROJECT_ID:-}" ]; then
  ask GET "/v2/projects/$KNOWN_PROJECT_ID"
  case "$code" in
    200) echo "$KNOWN_PROJECT_ID" >> "$tmp/ids" ;;
    404) ;; # deleted before
    401) stays "watsonx didn't accept this undeploy's sign-in (HTTP 401)" ;;
    403) stays "the undeploying identity isn't a member of it, or watsonx doesn't say (HTTP 403)" ;;
    *) stays "watsonx didn't say whether it's there (HTTP $code)" ;;
  esac
fi
bookmark='' page=0 # jq prints "read" first: an empty answer, which some versions accept, doesn't
while :; do
  page=$((page + 1))
  [ "$page" -le 10 ] || stays "there are too many projects to be sure which one it is"
  ask GET "/v2/projects?limit=100${bookmark:+&bookmark=$bookmark}"
  [ "$code" = 200 ] || stays "watsonx didn't list this identity's projects (HTTP $code)"
  # shellcheck disable=SC2016 # jq's variables
  "$jq" -er --arg name "$PROJECT_NAME" --arg storage "$STORAGE_GUID" \
    'if (.resources | type) == "array" then "read", (.resources[] | select(.entity.name == $name and .entity.storage.guid == $storage) | .metadata.guid // error) else error end' "$body" > "$tmp/page" 2> /dev/null \
    && [ "$(head -n 1 "$tmp/page")" = read ] || stays "watsonx's list of projects couldn't be read"
  tail -n +2 "$tmp/page" >> "$tmp/ids"
  next=$("$jq" -r 'if .resources == [] then empty else .bookmark // empty | @uri end' "$body" 2> /dev/null)
  if [ -z "$next" ] || [ "$next" = "$bookmark" ]; then break; fi
  bookmark=$next
done
ids=$(grep . "$tmp/ids" | sort -u)
case "$(printf '%s' "$ids" | grep -c .)" in
  0) done_ "No watsonx.ai project $PROJECT_NAME to delete: there is none on this deployment's storage that the undeploying identity is a member of. If there still is one: an Admin of it can delete it at $UI/projects. Nobody is one? See $DOCS" ;;
  1) id=$ids ;;
  *) stays "there are several that could be it ($(echo "$ids" | tr '\n' ' ' | sed 's/ $//')), so none was deleted" ;;
esac
plain "$id" || stays "watsonx gave an ID that can't be one"

# Is anyone's own work in it? The app keeps nothing there, so any asset or job is the owner's. `asset` is every type.
count() { [ "$code" = 200 ] && "$jq" -er 'if (.results | type) == "array" and (.total_rows | type) == "number" and (has("errors") | not) then [.total_rows, (.results | length)] | max else error end' "$body" 2> /dev/null; }
# Does another app use it? AI calls leave nothing in a project, but the app has to be a member. People don't count: the app
# makes its owner an Admin. The undeploying identity does neither; its ID is in its token.
# shellcheck disable=SC2016 # jq's variables
self=$("$jq" -rn --arg t "$token" '$t | split(".")[1] | gsub("-"; "+") | gsub("_"; "/") | . + ("=" * ((4 - length % 4) % 4)) | @base64d | fromjson | .iam_id // ""' 2> /dev/null)
ask GET "/v2/projects/$id/members"
# shellcheck disable=SC2016 # jq's variables
others=$([ "$code" = 200 ] && "$jq" -er --arg app "${APP_PROFILE_ID:-}" --arg self "${self#iam-}" \
  'if (.members | type) == "array" and .members != [] then [.members[] | (.id // "" | ltrimstr("iam-")) as $m | select(.type != "user" and ($m | startswith("IBMid-") | not) and ($m == "" or ($m != $app and $m != $self)))] | length else error end' "$body" 2> /dev/null) || others=''
[ -n "$others" ] || stays "whether another app uses it couldn't be checked (members: HTTP $code)"
[ "$others" = 0 ] || stays "another app or service may be using it (members that aren't people or this app: $others)"

ask POST "/v2/asset_types/asset/search?project_id=$id" '{"query":"*:*","limit":1}'
assets=$(count) || stays "whether it holds work of yours couldn't be checked (assets: HTTP $code)"
[ "$assets" = 0 ] || stays "it holds work that isn't the app's (assets: $assets)"
ask GET "/v2/jobs?project_id=$id&limit=1"
jobs=$(count) || stays "whether it holds work of yours couldn't be checked (jobs: HTTP $code)"
[ "$jobs" = 0 ] || stays "it holds work that isn't the app's (jobs: $jobs)"

# The documented way: it takes the project's bucket and storage keys along.
for attempt in 1 2 3; do
  call 60 DELETE "/transactional/v2/projects/$id"
  case "$code" in
    2*) done_ "The watsonx.ai project $PROJECT_NAME is deleted." ;;
    404) done_ "The watsonx.ai project $PROJECT_NAME is gone already." ;;
    000) why="watsonx didn't answer the delete in time, so it may still go" ;;
    *) why="watsonx refused to delete it (HTTP $code: $(reason))" ;;
  esac
  [ "$code" != 401 ] || break
  # An error, but is it gone all the same?
  call 15 GET "/v2/projects/$id"
  [ "$code" != 404 ] || done_ "The watsonx.ai project $PROJECT_NAME is deleted."
  if [ "$attempt" = 3 ] || [ "$(date +%s)" -ge "$END" ]; then break; fi
  sleep 10
done
stays "$why"
