#!/usr/bin/env bash
# The watsonx.ai project and undeploys, with real applies and destroys of modules/watsonx-project and its cleanup against a
# fake watsonx (a stub curl). An undeploy never fails; updates, renewals and changed triggers never delete.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
DIR=$(mktemp -d)
trap 'rm -rf "$DIR"' EXIT
export FAKE="$DIR/fake" CHECKPOINT_DISABLE=1 TF_IN_AUTOMATION=1
unset TF_VAR_ibmcloud_api_key IC_API_KEY IBMCLOUD_API_KEY IC_IAM_TOKEN IBMCLOUD_IAM_TOKEN
mkdir -p "$DIR/bin" "$DIR/tf"
export PATH="$DIR/bin:$PATH"
NEW=aaaaaaaa-0000-4000-8000-000000000001 # what a create makes
OLD=bbbbbbbb-0000-4000-8000-000000000002 # an earlier release's
printf '#!/bin/sh\nexit 0\n' > "$DIR/bin/sleep"
# Projects are files in $FAKE/projects, named by ID and holding "name storage". $FAKE/answers has "<METHOD> <path part>
# <status> [body]" lines that replace an answer.
cat > "$DIR/bin/curl" <<'STUB'
#!/bin/sh
cat >> "$FAKE/stdin"
echo "$*" >> "$FAKE/argv"
method=POST url='' out=''
while [ $# -gt 0 ]; do
  case "$1" in -o) out=$2 ;; -X) method=$2 ;; https://*) url=$1 ;; esac
  shift
done
path=${url#https://wx.example}
echo "$method $path" >> "$FAKE/calls"
say() { printf '%s' "$2" > "$out"; printf '%s' "$1"; exit 0; }
while read -r m part status text; do
  if [ "$m" = "$method" ]; then case "$path" in *"$part"*)
    [ "$status" != 000 ] || { printf 000; exit 28; }
    say "$status" "$text" ;; esac; fi
done < "$FAKE/answers"
id=$(echo "$path" | grep -oE '[0-9a-f]{8}-[0-9a-f-]{27}' | head -n 1)
[ -z "$id" ] || [ -f "$FAKE/projects/$id" ] || say 404 '{}'
case "$method $path" in
  *identity/token) say 200 '{"access_token":"from-the-key"}' ;;
  "POST /transactional"*) echo "app-watsonx cos-1" > "$FAKE/projects/aaaaaaaa-0000-4000-8000-000000000001"; say 201 '{"location":"/v2/projects/aaaaaaaa-0000-4000-8000-000000000001"}' ;;
  "DELETE /transactional"*) rm "$FAKE/projects/$id"; say 204 '' ;;
  "GET /v2/projects?"*)
    list=$(for f in "$FAKE"/projects/*; do [ -f "$f" ] || continue; read -r n s < "$f"; printf '{"metadata":{"guid":"%s"},"entity":{"name":"%s","storage":{"guid":"%s","properties":{"key":"storage-key"}}}},' "${f##*/}" "$n" "$s"; done)
    say 200 "{\"resources\":[${list%,}]}" ;;
  "GET "*/members) say 200 '{"members":[{"id":"Profile-1","role":"admin"}]}' ;;
  *asset/search*|*/v2/jobs*) say 200 '{"results":[],"total_rows":0}' ;;
  *) say 200 '{"entity":{}}' ;;
esac
STUB
chmod +x "$DIR/bin/curl" "$DIR/bin/sleep"

cat > "$DIR/tf/main.tf" <<EOF2
variable "known" { default = "" }
variable "renew" { default = "" }
variable "runtime" { default = "rt-1" }
variable "profile" { default = "Profile-1" }
variable "managed" { default = true }
locals { cos = "crn:v1:bluemix:public:cloud-object-storage:global:a/1:cos-1::" }
resource "terraform_data" "runtime" {
  input = "runtime"
  provisioner "local-exec" {
    when    = destroy
    command = "echo 'RUNTIME REMOVED' >> \$FAKE/calls"
  }
}
module "project" {
  count            = var.managed ? 1 : 0
  source           = "$ROOT/modules/watsonx-project"
  name             = "app-watsonx"
  dataplatform_api = "https://wx.example"
  dataplatform_ui  = "https://wx-ui.example"
  cos_crn          = local.cos
  runtime          = { name = "r", guid = var.runtime, crn = var.runtime }
  iam_token        = "Bearer deploy-token"
  member           = { id = var.profile, name = "p" }
  renew            = var.renew
  known_project_id = var.known
}
module "cleanup" {
  source           = "$ROOT/modules/watsonx-project/cleanup"
  managed          = var.managed
  name             = "app-watsonx"
  known_project_id = var.known
  app_profile_id   = var.profile
  cos_crn          = local.cos
  dataplatform_api = "https://wx.example"
  dataplatform_ui  = "https://wx-ui.example"
  depends_on       = [terraform_data.runtime, module.project]
}
EOF2
cd "$DIR/tf"
terraform init -input=false > /dev/null

tf() { terraform "$@" -auto-approve -input=false -no-color > "$DIR/log" 2>&1 || { cat "$DIR/log"; echo "FAILED: terraform $*"; exit 1; }; }
fail() { echo "FAILED: $1"; cat "$DIR/log" "$FAKE/calls"; exit 1; }
deletes() { grep -c '^DELETE' "$FAKE/calls" || true; }
fresh() { rm -rf "$FAKE" terraform.tfstate*; mkdir -p "$FAKE/projects"; touch "$FAKE/answers" "$FAKE/calls" "$FAKE/argv" "$FAKE/stdin"; }
# undeploy <case> <what the log says> <DELETE calls> <projects left> [terraform arguments]: after a deploy.
undeploy() {
  name=$1 says=$2 dels=$3 left=$4
  shift 4
  : > "$FAKE/calls"
  tf destroy "$@"
  line=$(grep 'module.cleanup.terraform_data.this (local-exec): ' "$DIR/log" | grep -v 'Executing:' | sed 's/.*(local-exec): //')
  [ "$(echo "$line" | grep -c .)" = 1 ] || fail "$name: not one line: $line"
  echo "$line" | grep -qE "$says" || fail "$name: said: $line"
  [ "$(deletes)" = "$dels" ] || fail "$name: $(deletes) deletes, not $dels"
  [ "$(find "$FAKE/projects" -type f | wc -l | tr -d ' ')" = "$left" ] || fail "$name: projects left"
  [ "$(tail -n 1 "$FAKE/calls")" = 'RUNTIME REMOVED' ] || fail "$name: the runtime went first"
  [ ! -f terraform.tfstate ] || [ "$(terraform state list | wc -l | tr -d ' ')" = 0 ] || fail "$name: something stays in the state"
  if grep -qE 'env-token|from-the-key|the-api-key|storage-key' "$DIR/log" "$FAKE/argv" terraform.tfstate*; then fail "$name: a secret leaked"; fi
  echo "ok  $name: $line"
}
REFUSED='{"reason":"Cannot delete the project due to failure retrieving active jobs and runtimes"}'
export IC_IAM_TOKEN='Bearer env-token'

fresh; tf apply; undeploy "success" 'is deleted\.$' 1 0
grep -q 'Bearer env-token' "$FAKE/stdin" || fail "the token Schematics sets wasn't used"
fresh; tf apply; echo "DELETE /transactional 400 $REFUSED" > "$FAKE/answers"; undeploy "refused as before v2.5.2" 'stays: watsonx refused .*HTTP 400.*active jobs and runtimes.*undeploy\.md' 3 1
fresh; tf apply; echo "DELETE /transactional 403 $REFUSED" > "$FAKE/answers"; undeploy "refused with a 403" 'stays: watsonx refused .*HTTP 403' 3 1
fresh; tf apply; echo "GET /v2/projects? 401 {}" > "$FAKE/answers"; undeploy "401" 'stays: .*HTTP 401' 0 1
fresh; tf apply; echo "GET /v2/projects? 403 {}" > "$FAKE/answers"; undeploy "403 on the list" 'stays: .*HTTP 403' 0 1
fresh; tf apply; echo "DELETE /transactional 401 {}" > "$FAKE/answers"; undeploy "401 on the delete" 'stays: .*HTTP 401' 1 1
fresh; tf apply; echo "DELETE /transactional 404 {}" > "$FAKE/answers"; undeploy "404 on the delete" 'gone already' 1 1
fresh; tf apply; rm "$FAKE/projects/$NEW"; undeploy "deleted in the app before" 'No watsonx.ai project .* to delete' 0 0
fresh; tf apply; echo "GET /v2/projects? 000" > "$FAKE/answers"; undeploy "no answer" 'stays: .*HTTP 000' 0 1
fresh; tf apply; echo "DELETE /transactional 000" > "$FAKE/answers"; undeploy "delete without an answer" "stays: watsonx didn't answer the delete" 3 1
fresh; tf apply; (unset IC_IAM_TOKEN; undeploy "no credential" 'stays: .*no IBM Cloud credential' 0 1)
fresh; tf apply; (unset IC_IAM_TOKEN; export TF_VAR_ibmcloud_api_key=the-api-key; undeploy "an API key" 'is deleted\.$' 1 0) # pragma: allowlist secret
fresh; tf apply; echo 'app-watsonx cos-1' > "$FAKE/projects/$OLD"; undeploy "two matches" 'stays: there are several.*none was deleted' 0 2
fresh; tf apply; echo 'app-watsonx cos-2' > "$FAKE/projects/$NEW"; undeploy "same name, other storage" 'No watsonx.ai project .* to delete' 0 1
fresh; tf apply; echo 'POST asset/search 200 {"results":[{}],"total_rows":7}' > "$FAKE/answers"; undeploy "the owner's assets" 'stays: it holds work.*assets: 7' 0 1
fresh; tf apply; echo 'GET /v2/jobs 200 {"results":[{}],"total_rows":1}' > "$FAKE/answers"; undeploy "the owner's jobs" 'stays: it holds work.*jobs: 1' 0 1
fresh; tf apply; echo 'GET /v2/jobs 403 {}' > "$FAKE/answers"; undeploy "jobs can't be read" "stays: whether it holds work.*couldn't be checked \(jobs: HTTP 403\)" 0 1
fresh; tf apply; echo 'POST asset/search 200 {}' > "$FAKE/answers"; undeploy "assets make no sense" "stays: whether it holds work.*couldn't be checked" 0 1
# Who else is a member: another deployment can use this project (existing_watsonx_ai_project_id there).
members() { echo "GET /members 200 {\"members\":[{\"id\":\"Profile-1\",\"type\":\"profile\"}$1]}" > "$FAKE/answers"; }
fresh; tf apply; members ',{"id":"Profile-2","type":"profile"}'; undeploy "another app uses it" 'stays: another app .*: 1\)' 0 1
fresh; tf apply; members ',{"id":"iam-ServiceId-9"}'; undeploy "a service ID uses it" 'stays: another app' 0 1
fresh; tf apply; members ',{"role":"admin"}'; undeploy "a member without an ID" 'stays: another app' 0 1
fresh; tf apply; members ',{"id":"IBMid-1","type":"user"},{"id":"IBMid-2"}'; undeploy "people are members" 'is deleted\.$' 1 0
fresh; tf apply; members ',{"id":"iam-ServiceId-7","type":"service"}'
(payload=$(printf '{"iam_id":"iam-ServiceId-7"}' | base64 | tr -d '=\n' | tr '+/' '-_'); export IC_IAM_TOKEN="Bearer head.$payload.sig"; undeploy "the undeploying identity is a member" 'is deleted\.$' 1 0)
fresh; tf apply; echo 'GET /members 403 {}' > "$FAKE/answers"; undeploy "members can't be read" "stays: whether another app uses it couldn't be checked .*403" 0 1
fresh; tf apply; echo 'GET /members 200 {"members":[]}' > "$FAKE/answers"; undeploy "no members at all" "stays: whether another app uses it couldn't be checked" 0 1
fresh; tf apply; echo 'GET /v2/projects? 200' > "$FAKE/answers"; undeploy "an empty list answer" "stays: watsonx's list of projects couldn't be read" 0 1
fresh; tf apply; echo 'POST asset/search 200 {"results":[]}' > "$FAKE/answers"; undeploy "assets without a total" "stays: whether it holds work.*couldn't be checked" 0 1
fresh; echo 'old-name cos-1' > "$FAKE/projects/$OLD"; tf apply -var known=$OLD; undeploy "an earlier release's project" 'is deleted\.$' 1 0 -var known=$OLD
fresh; echo 'old-name cos-1' > "$FAKE/projects/$OLD"; tf apply -var known=$OLD; echo "GET /v2/projects/$OLD 403 {}" > "$FAKE/answers"; undeploy "an earlier release's project, another identity" 'stays: .*HTTP 403' 0 1 -var known=$OLD
fresh; echo 'theirs cos-1' > "$FAKE/projects/$OLD"; tf apply -var managed=false; undeploy "the owner's own project" 'no watsonx.ai project of its own' 0 1 -var managed=false

# From a release without the cleanup: the update only adds it.
fresh; mv main.tf with; awk '/^module "cleanup"/ { exit } { print }' with > main.tf; tf apply
mv with main.tf; terraform init -input=false > /dev/null; : > "$FAKE/calls"
tf apply; [ ! -s "$FAKE/calls" ] || fail "the update asked watsonx something"
undeploy "updated from a release without this" 'is deleted\.$' 1 0

fresh; tf apply
for change in '' '-var renew=r1' '-var runtime=rt-2' '-var profile=Profile-2' '-var known=cccccccc-0000-4000-8000-000000000003' '-var managed=false' ''; do
  # shellcheck disable=SC2086 # no argument, or two
  tf apply $change
  if grep -q 'delete-project' "$DIR/log" || [ "$(deletes)" != 0 ]; then fail "an update with '$change' ran the cleanup"; fi
  echo "ok  update '$change': nothing deleted"
done
echo "The undeploy step: every case as expected."
