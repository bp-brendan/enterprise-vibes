# The watsonx.ai project an app's AI calls run in. The runtime needs a project (or a deployment space) for every call, and
# only a project's members can use, change or delete it.
#
# That is a problem when IBM Cloud Projects deploys: it makes a new service ID for every operation. The one that created the
# project is its only Admin and is gone afterwards, so a later undeploy can't delete the project ("Cannot delete the
# project due to failure retrieving active jobs and runtimes", 403), and that failed the whole undeploy. Terraform's
# watsonx-ai module always deletes, so the project is managed here:
# - its owner is made an Admin at creation, so a person can always open and delete it;
# - Terraform deletes it only when the identity that deployed last is one that comes back (a person or a trusted
#   profile) and is a member; otherwise an undeploy leaves the project and finishes;
# - reading or updating this resource never asks for membership.
locals {
  # An address that answers anyone with 200 and JSON. The restapi provider reads, updates and "deletes" through it when
  # there is nothing to ask the watsonx API, because it treats any other answer as "the project is gone" or a failure.
  no_op = "//iam.cloud.ibm.com/identity/.well-known/openid-configuration"
  api   = trimprefix(var.dataplatform_api, "https:")

  project_id = regex("([a-f0-9-]{36})$", restapi_object.this.id)[0]
  returning  = !startswith(var.deployer_iam_id, "iam-ServiceId-") && var.deployer_iam_id != ""
  deletable  = local.returning && try(data.http.access[0].status_code == 200, false)

  owner_iam_id = try([for u in jsondecode(data.http.owner[0].response_body).resources : u.iam_id if lower(u.email) == lower(var.owner_email)][0], "")
}

resource "restapi_object" "this" {
  path          = local.api
  create_method = "POST"
  create_path   = "${local.api}/transactional/v2/projects?verify_unique_name=true"
  id_attribute  = "location"
  data = jsonencode({
    name        = var.name
    generator   = "terraform-ibm-watsonx-ai"
    type        = "wx"
    description = "AI project of an app deployed with Terraform. Deleting it turns the app's AI off."
    public      = true
    tags        = ["watsonx-ai"]
    storage     = { type = "bmcos_object_storage", guid = split(":", var.cos_crn)[7], resource_crn = var.cos_crn, delegated = false }
    compute     = [{ name = var.runtime.name, guid = var.runtime.guid, type = "machine_learning", crn = var.runtime.crn }]
    settings    = { access_restrictions = { data = false } }
  })

  ignore_all_server_changes = true
  read_method               = "GET"
  read_path                 = local.no_op
  update_method             = "GET"
  update_path               = local.no_op
  destroy_method            = "GET"
  destroy_path              = local.no_op
}

# Can whoever deploys now delete it later?
data "http" "access" {
  count = local.returning ? 1 : 0
  url   = "${var.dataplatform_api}/v2/projects/${local.project_id}"

  request_headers = {
    Accept        = "application/json"
    Authorization = var.iam_token
  }
}

# The delete, apart from the project so that a deploy can decide it anew without touching the project.
resource "restapi_object" "delete" {
  path           = local.no_op
  object_id      = local.project_id
  data           = jsonencode({ project = local.project_id })
  create_method  = "GET"
  create_path    = local.no_op
  read_method    = "GET"
  read_path      = local.no_op
  update_method  = "GET"
  update_path    = local.no_op
  destroy_method = local.deletable ? "DELETE" : "GET"
  destroy_path   = local.deletable ? "${local.api}/transactional/v2/projects/${local.project_id}" : local.no_op
  force_new      = [local.project_id]

  ignore_all_server_changes = true
}

data "http" "owner" {
  count = var.owner_email != "" && var.account_id != "" ? 1 : 0
  url   = "https://user-management.cloud.ibm.com/v2/accounts/${var.account_id}/users?user_id=${urlencode(var.owner_email)}"

  request_headers = {
    Accept        = "application/json"
    Authorization = var.iam_token
  }
}

# The owner as Admin. Only a member can add one, so this works when the project is made; for an older project deployed by a
# service ID it says how to get in instead. Never fails the deployment.
resource "terraform_data" "owner" {
  count = var.owner_email != "" ? 1 : 0

  triggers_replace = {
    project_id = local.project_id
    owner      = lower(var.owner_email)
  }

  provisioner "local-exec" {
    command = <<-EOT
      set -u
      body=$(mktemp)
      trap 'rm -f "$body"' EXIT
      say() {
        echo "WARNING: $1 The deployment is complete and the app's AI is not affected. To open or delete the project later: $HOW"
        exit 0
      }
      [ "$OWNER_IAM_ID" = "$DEPLOYER_IAM_ID" ] && exit 0 # its creator already
      [ -n "$OWNER_IAM_ID" ] || say "The project's owner couldn't be found among the account's users, so they aren't an Admin of the watsonx.ai project."
      for attempt in 1 2 3 4; do
        code=$(curl -sS -o "$body" -w '%%{http_code}' -X POST "$API/v2/projects/$PROJECT_ID/members" \
          -H "Authorization: $IAM_TOKEN" -H "Content-Type: application/json" --data "$MEMBERS") || code=000
        case "$code" in
          2*|409) echo "The owner is an Admin of the watsonx.ai project (HTTP $code)."; exit 0 ;;
          400|401|403) break ;;
        esac
        sleep 15
      done
      say "The owner couldn't be made an Admin of the watsonx.ai project (HTTP $code)."
    EOT
    environment = {
      API             = var.dataplatform_api
      PROJECT_ID      = local.project_id
      IAM_TOKEN       = nonsensitive(var.iam_token)
      OWNER_IAM_ID    = local.owner_iam_id
      DEPLOYER_IAM_ID = var.deployer_iam_id
      HOW             = "someone with the Manager role on the IBM Cloud Pak for Data service chooses Join as admin on ${var.dataplatform_ui}/projects."
      MEMBERS = jsonencode({
        members = [{ id = local.owner_iam_id, user_name = var.owner_email, role = "admin", state = "ACTIVE", type = "user" }]
      })
    }
  }
}
