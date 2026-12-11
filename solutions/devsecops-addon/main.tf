locals {
  # Code Engine project names as IBM's architecture creates them (add_code_engine_prefix defaults to true).
  ci_project = "${var.prefix}-${var.ci_code_engine_project}"
  cd_project = "${var.prefix}-${var.cd_code_engine_project}"

  console_toolchains = "https://cloud.ibm.com/devops/toolchains?env_id=ibm:yp:${var.region}"
  primary_url        = var.ci_toolchain_url != "" ? var.ci_toolchain_url : local.console_toolchains
}
