# Enterprise Vibes Clubhouse: DevSecOps pipelines add-on (paid)

**This add-on costs money** (roughly \$40 to \$420 a month; see [docs/devsecops-addon.md](../../docs/devsecops-addon.md)). It is offered as an optional, off-by-default add-on on the Carbon and Internal Tools flavors only, never on Quickstart.

This Terraform creates nothing and needs no provider. The work happens in its catalog dependency (`ibm_catalog.json`, product `enterprise-vibes-devsecops`, flavor `code-engine`): IBM's own **DevSecOps Application Lifecycle Management** architecture, `deploy-arch-ibm-devsecops-alm`, flavor `devsecopsce` (*Deploy to Code Engine*), from catalog `1082e7d2-5e2f-0a11-a3bc-f88a8e1931fc`, offering `e1c16cac-7ea8-413f-a819-67e3a3251e44-global`, version `>=3.2.0`.

- **Inputs passed to IBM's architecture** (`input_mapping` with `reference_version`): `prefix`, `region` (as `toolchain_region`), `toolchain_name`, `app_repo_url` (as `app_repo_existing_url`), `app_repo_branch`, `app_repo_git_provider` (as `app_repo_existing_git_provider`), `registry_namespace`, `ci_code_engine_project`, `cd_code_engine_project` and `cd_service_plan`.
- **Inputs filled in from IBM's outputs:** `ci_toolchain_url`, `cd_toolchain_url` and `cc_toolchain_url`.
- **Outputs:** `cost_notice`, `toolchain_settings`, the three toolchain URLs, `next_steps_text`, `next_step_primary_label` and `next_step_primary_url`.

IBM's own required inputs (Secrets Manager `sm_*`, evidence bucket `cos_*`) are set on its configuration in the project.

Why a thin wrapper and not a module call: IBM's solution has nearly 300 inputs and its own provider configuration. A catalog dependency deploys IBM's published, IBM-supported version as is, and lets Projects show and price it. This wrapper only presets the Vibes-relevant inputs, and its parity with `ibm_catalog.json` is checked by `ci/validate_catalog.py`.
