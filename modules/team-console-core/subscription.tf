# =============================================================================
# Workplane subscription: an IBM Cloud service instance of "workplane" (Free: one per account;
# Standard: charged per month, reported to IBM by the Workplane service broker). Gated by create_service_instance
# (default false) until the service is registered in the IBM Cloud catalog.
# =============================================================================
locals {
  workplane_instance_name = "${local.name_prefix}-workplane"
  # Global catalog ID of the workplane "free" plan. Replace when Partner Center assigns it.
  workplane_free_plan_id = "TODO-workplane-free-plan-id"
  # One Free Workplane per account is our rule: the broker enforces it (IBM blocks a second instance only on Lite
  # plans). This check only gives a clear answer before the deploy starts.
  check_workplane_free = var.create_service_instance && var.workplane_plan == "free"
  # Active Free Workplane instances in the account other than this deployment's own.
  other_workplane_free = [
    for r in try(jsondecode(data.http.workplane_free[0].response_body).resources, []) : r
    if try(r.state, "") == "active" && try(r.name, "") != local.workplane_instance_name
  ]
}

data "http" "workplane_free" {
  count = local.check_workplane_free ? 1 : 0
  url   = "${local.resource_controller_api}/v2/resource_instances?resource_plan_id=${local.workplane_free_plan_id}&type=service_instance&limit=100"

  request_headers = {
    Accept        = "application/json"
    Authorization = local.deployer_iam_token
  }

  retry {
    attempts     = 3
    min_delay_ms = 1000
  }

  lifecycle {
    postcondition {
      condition     = self.status_code == 200
      error_message = "Could not check for an existing Free Workplane (Resource Controller HTTP ${self.status_code})."
    }
  }
}

# Teardown: `terraform destroy` (or undeploying this configuration in IBM Cloud Projects, including a self-destruct
# undeploy) deletes this instance, and IBM then calls the broker (reclamation disable, then the final OSB DELETE),
# which reports no further months. Keep it deletable: no prevent_destroy, no ignore_changes, and nothing may
# reference it, so it stays a leaf that Terraform destroys in its first wave even if other resources fail to delete
# (teamspace-broker/test/teardown.test.js checks this).
resource "ibm_resource_instance" "workplane" {
  count             = var.create_service_instance ? 1 : 0
  name              = local.workplane_instance_name
  service           = "teamspace"
  plan              = var.workplane_plan
  location          = var.region
  resource_group_id = local.resource_group_id
  tags              = local.effective_tags

  lifecycle {
    precondition {
      condition     = !local.check_workplane_free || length(local.other_workplane_free) == 0
      error_message = "Your account already has a free Workplane; set workplane_plan = standard (charged monthly; planned US$149 per additional Workplane, less from the 6th)."
    }
  }

  timeouts {
    create = "15m"
    delete = "15m"
  }
}
