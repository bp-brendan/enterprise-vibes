# The watsonx.ai project an app's AI calls run in. The runtime needs a project for every call, and only a project's members
# can use, change or delete it.
#
# As a Terraform resource it ties every plan and undeploy to watsonx: another deploying identity can't read it (403), and an
# undeploy has failed on it ("Cannot delete the project due to failure retrieving active jobs and runtimes", with a 403
# inside) although the identity was the one that made it. The cause of that 403 isn't known. So a script makes the project
# when there is none with this name, with the app's trusted profile as its Admin (on an older project too, when the deploying identity may), and from then on the app looks after it
# (finds it among its own projects, adds the owner, deletes it when asked). Terraform never reads, changes or deletes it,
# and an undeploy leaves it unless it was deleted in the app first.
resource "terraform_data" "this" {
  # On a first deploy, an update, or when one of these changes. Not on every deploy: each plan would then show a change, which
  # IBM Cloud Projects may report as drift. A project someone deleted comes back with a new `renew` value.
  triggers_replace = {
    name    = var.name
    storage = var.cos_crn
    runtime = var.runtime.crn
    profile = var.member.id
    release = var.release
    renew   = var.renew
    script  = filesha256("${path.module}/scripts/ensure-project.sh")
  }

  provisioner "local-exec" {
    command = "sh '${path.module}/scripts/ensure-project.sh'" # warns, never fails
    environment = {
      API          = var.dataplatform_api
      UI           = var.dataplatform_ui
      PROJECT_NAME = var.name
      PROFILE_ID   = var.member.id
      PROFILE_NAME = var.member.name
      # nonsensitive() so Terraform shows the script's output, which never has the token.
      IAM_TOKEN = nonsensitive(var.iam_token)
      PROJECT = jsonencode({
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
      # watsonx identifies a trusted profile by its profile ID in both fields; the IAM ID ("iam-Profile-...") is refused.
      MEMBERS = jsonencode({
        members = [{ id = var.member.id, user_name = var.member.id, role = "admin", state = "ACTIVE", type = "profile" }]
      })
      STORAGE_GUID  = split(":", var.cos_crn)[7]
      RUNTIME_GUID  = var.runtime.guid
      COMPUTE       = jsonencode({ compute = [{ name = var.runtime.name, guid = var.runtime.guid, type = "machine_learning", crn = var.runtime.crn, credentials = {} }] })
      MEMBER_UPDATE = jsonencode({ members = [{ id = var.member.id, user_name = var.member.id, role = "admin" }] })
    }
  }
}
