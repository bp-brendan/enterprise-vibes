#!/usr/bin/env bash
# Register Workplane in a watsonx Orchestrate instance as the remote MCP server "workplane" (auto_register_orchestrate).
# Replays the calls the watsonx Orchestrate ADK makes for:
#   orchestrate connections add/configure/set-credentials -a workplane --env draft|live --kind bearer --type team
#   orchestrate toolkits add --kind mcp --name workplane --url <console>/mcp --transport streamable_http --tools "*" --app-id workplane
# Idempotent (existing connection/config/credentials are updated, an existing toolkit is replaced) and best effort:
# always exits 0 and prints one "watsonx Orchestrate registration: ..." line. The key is sent on stdin, never echoed.
#
# Inputs (environment): ORCHESTRATE_API (https://api.<region>.watson-orchestrate.cloud.ibm.com/instances/<guid>),
# IAM_TOKEN (bearer IAM access token, "Bearer " prefix optional), MCP_URL, MCP_KEY,
# APP_ID (default workplane), TOOLKIT_NAME (default workplane), GUIDE_URL (guided steps), RETRIES (default 3).
set -u

APP_ID="${APP_ID:-workplane}"
TOOLKIT_NAME="${TOOLKIT_NAME:-workplane}"
RETRIES="${RETRIES:-3}"
GUIDE_URL="${GUIDE_URL:-docs/team-console.md#watsonx-orchestrate}"
TOKEN="${IAM_TOKEN:-}"
TOKEN="${TOKEN#Bearer }"
API="${ORCHESTRATE_API%/}/v1/orchestrate"
WORK="$(mktemp -d 2>/dev/null || echo "/tmp/tc-orch-$$")"
mkdir -p "$WORK"
trap 'rm -rf "$WORK"' EXIT

done_with() { echo "watsonx Orchestrate registration: $1"; [ "$1" = registered ] || echo "Finish it in two minutes with the guided steps: $GUIDE_URL"; exit 0; }

for v in ORCHESTRATE_API MCP_URL MCP_KEY; do
  [ -n "${!v:-}" ] || done_with "skipped (missing $v)"
done
command -v curl >/dev/null 2>&1 || done_with "skipped (curl is not available)"
# A long apply can outlive the plan-time token: mint a fresh one from the deploy environment's key when there is one
# (IC_API_KEY in Schematics). The key goes on stdin; Workplane never takes or stores it.
if [ -n "${IC_API_KEY:-}" ]; then
  FRESH=$(printf '%s' "$IC_API_KEY" | curl -sS -m 30 -X POST "${IAM_ENDPOINT:-https://iam.cloud.ibm.com}/identity/token" \
    -H "Content-Type: application/x-www-form-urlencoded" -H "Accept: application/json" \
    --data "grant_type=urn:ibm:params:oauth:grant-type:apikey" --data-urlencode "apikey@-" 2>/dev/null \
    | grep -o '"access_token"[[:space:]]*:[[:space:]]*"[^"]*"' | sed 's/.*:[[:space:]]*"\(.*\)"$/\1/')
  [ -n "$FRESH" ] && TOKEN="$FRESH"
fi
[ -n "$TOKEN" ] || done_with "skipped (no IAM token in the deploy environment)"

# req METHOD PATH [BODY]: body goes on stdin so secrets never appear in the process list. Sets CODE and leaves the
# response in $WORK/out. Retries 5xx and connection errors.
req() {
  local method="$1" path="$2" body="${3-}" attempt=1
  while :; do
    if [ -n "$body" ]; then
      CODE=$(printf '%s' "$body" | curl -sS -m 30 -o "$WORK/out" -w '%{http_code}' -X "$method" "$API$path" \
        -H "Authorization: Bearer $TOKEN" -H "Accept: application/json" -H "Content-Type: application/json" --data-binary @- 2>"$WORK/err") || CODE=000
    else
      CODE=$(curl -sS -m 30 -o "$WORK/out" -w '%{http_code}' -X "$method" "$API$path" \
        -H "Authorization: Bearer $TOKEN" -H "Accept: application/json" 2>"$WORK/err") || CODE=000
    fi
    case "$CODE" in 000|5*) ;; *) return 0 ;; esac
    [ "$attempt" -ge "$RETRIES" ] && return 0
    attempt=$((attempt + 1))
    sleep 5
  done
}
ok() { case "$CODE" in 2*) return 0 ;; *) return 1 ;; esac; }
# First value of a JSON string field in the last response (flat grep: enough for ids).
field() { grep -o "\"$1\"[[:space:]]*:[[:space:]]*\"[^\"]*\"" "$WORK/out" 2>/dev/null | head -n1 | sed 's/.*:[[:space:]]*"\(.*\)"$/\1/'; }
# JSON string escape for values we put in bodies (keys and URLs are [A-Za-z0-9_:/.-]; this is belt and braces).
js() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
fail() { done_with "failed ($1: HTTP $CODE)"; }

APP="$(js "$APP_ID")"

# 1. Connection (app id). 409 or an existing record means it is already there.
req GET "/connections/applications?app_id=$APP_ID"
if ! ok || ! grep -q "\"app_id\"[[:space:]]*:[[:space:]]*\"$APP_ID\"" "$WORK/out"; then
  req POST "/connections/applications" "{\"app_id\":\"$APP\"}"
  ok || [ "$CODE" = 409 ] || fail "create connection"
fi

# 2. Draft and live configurations: team credentials, bearer token. Then the key for each environment.
for env in draft live; do
  CONFIG="{\"app_id\":\"$APP\",\"environment\":\"$env\",\"preference\":\"team\",\"security_scheme\":\"bearer_token\",\"sso\":false}"
  req GET "/connections/applications/$APP_ID/configurations/$env"
  if ok; then
    req PATCH "/connections/applications/$APP_ID/configurations/$env" "$CONFIG"
  else
    req POST "/connections/applications/$APP_ID/configurations" "$CONFIG"
  fi
  ok || fail "configure $env connection"

  CREDS="{\"runtime_credentials\":{\"token\":\"$(js "$MCP_KEY")\"}}"
  req GET "/connections/applications/runtime_credentials?app_id=$APP_ID&env=$env"
  if ok; then
    req PATCH "/connections/applications/$APP_ID/configs/$env/runtime_credentials" "$CREDS"
  else
    req POST "/connections/applications/$APP_ID/configs/$env/runtime_credentials" "$CREDS"
  fi
  ok || fail "set $env credentials"
done

# 3. The connection id the toolkit binds to.
req GET "/connections/applications?app_id=$APP_ID"
CONNECTION_ID="$(field connection_id)"
[ -n "$CONNECTION_ID" ] || fail "read connection id"

# 4. Remote MCP toolkit. Toolkits can't be edited in place, so an existing one is deleted and created again
#    (that also re-imports the tool list, which Orchestrate doesn't refresh on its own).
req GET "/toolkits?names=$TOOLKIT_NAME&include=global"
if ok; then
  OLD_ID="$(field id)"
  if [ -n "$OLD_ID" ]; then
    req DELETE "/toolkits/$OLD_ID"
    ok || [ "$CODE" = 404 ] || fail "replace existing toolkit"
  fi
fi
TOOLKIT="{\"name\":\"$(js "$TOOLKIT_NAME")\",\"description\":\"Workplane: the team's IBM Cloud projects, outputs, catalog, apps, skills and notes (read-only).\",\"mcp\":{\"tools\":[\"*\"],\"connections\":{\"$APP\":\"$(js "$CONNECTION_ID")\"},\"server_url\":\"$(js "$MCP_URL")\",\"transport\":\"streamable_http\",\"metadata\":{\"allowed_context\":[\"tenant_id\",\"agent_id\"]}}}"
req POST "/toolkits" "$TOOLKIT"
ok || fail "add MCP server"
done_with registered
