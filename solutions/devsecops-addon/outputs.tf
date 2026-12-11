output "cost_notice" {
  description = "What this add-on costs."
  value       = "This add-on costs money. IBM bills the Continuous Delivery ${var.cd_service_plan} plan, Secrets Manager, the evidence storage, Container Registry and the Code Engine projects the pipelines deploy to on your own account. Undeploy it to stop the charges. See docs/devsecops-addon.md for an estimate."
}

output "toolchain_settings" {
  description = "The settings this add-on passed to IBM's DevSecOps architecture."
  value = {
    toolchain_name         = var.toolchain_name
    region                 = var.region
    app_repo_url           = var.app_repo_url
    app_repo_branch        = var.app_repo_branch
    app_repo_git_provider  = var.app_repo_git_provider
    registry_namespace     = var.registry_namespace
    ci_code_engine_project = local.ci_project
    cd_code_engine_project = local.cd_project
    cd_service_plan        = var.cd_service_plan
  }
}

output "ci_toolchain_url" {
  description = "CI toolchain: builds, scans and test-deploys every change."
  value       = var.ci_toolchain_url
}

output "cd_toolchain_url" {
  description = "CD toolchain: promotes a passing build to production with evidence."
  value       = var.cd_toolchain_url
}

output "cc_toolchain_url" {
  description = "CC toolchain: re-scans what is running on a schedule."
  value       = var.cc_toolchain_url
}

output "next_steps_text" {
  description = "Plain-English next steps after deploy."
  value = join("\n", [
    "DevSecOps pipelines are set up for ${var.app_repo_url} (${var.app_repo_branch}). They cost money while deployed.",
    "1. Open the CI toolchain and run its manual trigger once, or push to ${var.app_repo_branch}: it builds your Dockerfile, scans the code and image, and deploys a test copy to the Code Engine project ${local.ci_project}.",
    "2. Promote a passing build with the CD toolchain: it deploys to ${local.cd_project} and records evidence.",
    "3. The CC toolchain re-scans on a schedule. Its findings open issues in the compliance issues repository.",
    "4. To stop the charges, undeploy this add-on. Undeploy it before your Clubhouse deployment if you added it from there.",
  ])
}

output "next_step_primary_label" {
  description = "Primary next-step button label."
  value       = "Open the CI toolchain"
}

output "next_step_primary_url" {
  description = "Primary next-step URL (the CI toolchain, or the toolchains list until it is known)."
  value       = local.primary_url
}
