# The watsonx.ai project an app's AI calls run in. The runtime needs a project for every call, and only a project's members
# can use, change or delete it.
#
# IBM Cloud Projects makes a new identity for every operation, so whoever creates the project is gone by the next deploy.
# As a Terraform resource it then fails plans and undeploys (403). So a script makes it, when there is none with this name,
# and makes the app's trusted profile its Admin: the one identity that stays. From then on the app looks after it (finds it
# among its own projects, adds the owner, deletes it when asked). Terraform never reads, changes or deletes it, and an
# undeploy leaves it unless it was deleted in the app first.
resource "terraform_data" "this" {
  # Every deploy, so a project someone deleted comes back. With one in place this is a single refused request.
  triggers_replace = timestamp()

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
        description = "AI project of an app deployed with Terraform. Deleting it turns the app's AI off until the next deploy."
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
    }
  }
}
