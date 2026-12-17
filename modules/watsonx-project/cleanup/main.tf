# On an undeploy, tries to delete the watsonx.ai project this deployment made. It never fails the undeploy: the script always
# exits 0 and says in one line whether the project is gone, or stays and how to delete it.
#
# A destroy-time provisioner also runs when Terraform replaces a resource, or when its count goes to 0. So this resource has
# no triggers and the callers give it no count: what changes goes into `input`, which Terraform updates in place. Only
# removing the whole deployment destroys it, or someone who targets or replaces it by hand (`destroy -target`, `-replace`).
# Never add triggers_replace, replace_triggered_by or a count here.
#
# `input` is all the provisioner can read, and it's kept in the state: no token or key belongs in it. The script takes the
# deploying identity's credential from the environment Terraform runs in.
resource "terraform_data" "this" {
  input = {
    managed          = tostring(var.managed)
    name             = var.name
    known_project_id = var.known_project_id
    storage_guid     = split(":", var.cos_crn)[7]
    api              = var.dataplatform_api
    ui               = var.dataplatform_ui
    app_profile_id   = var.app_profile_id
  }

  provisioner "local-exec" {
    when       = destroy
    on_failure = continue
    command    = "sh '${path.module}/scripts/delete-project.sh'"
    environment = {
      MANAGED          = self.input.managed
      PROJECT_NAME     = self.input.name
      KNOWN_PROJECT_ID = self.input.known_project_id
      STORAGE_GUID     = self.input.storage_guid
      API              = self.input.api
      UI               = self.input.ui
      APP_PROFILE_ID   = self.input.app_profile_id
    }
  }
}
