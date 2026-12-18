# CI

Every check runs free: this repository is public, so GitHub-hosted `ubuntu-latest` runners cost nothing. No job uses larger or self-hosted runners, a paid service or IBM Cloud credentials. The live IBM Cloud deploy tests are the one exception, and they only run when you start them.

## When jobs run

| Event | What runs |
| --- | --- |
| Pull request to `main` | `Changed areas` decides which jobs the diff needs (`ci/changed-areas.sh`). A change under `.github/workflows/` or to the shared CI scripts runs everything. A new push cancels the older run. |
| Push to `main`, `v*` / `tc-v*` tags | Everything, then the container publish jobs. These runs always finish. |
| Nightly (04:23 UTC) and *Run workflow* | Everything, plus external link checks and image scans, to catch changes that cross areas. |
| `deploy-tests.yml` | Manual only (`workflow_dispatch`). Deploys to the `IBMCLOUD_API_KEY` secret's own account on free (Lite) plans and removes what it creates. |
| `broker-uptime.yml` | Every 10 minutes at best, and manual. The [outside check](../teamspace-broker/RUNBOOK.md#outside-check) on the live Workplane broker; not a test of this code. |
| `starter-templates.yml` | `starter-v*` tags only. Packages the starter templates. |

Every job has `timeout-minutes`. Caches cover npm (`ci/e2e`), the Playwright browser, pip, Go modules, Terraform providers, TFLint plugins and pre-commit.

## Jobs

| Job | Area (PR filter) | Checks |
| --- | --- | --- |
| Node.js 22 App Tests | `app/` | `node --test` with built-in coverage. Fails below the floor. |
| Workplane App Tests | `team-console-app/`, Workplane Terraform, catalog | Same as above, plus fleet_policy key parity (`test/fleet-keys-parity.test.js`) and the da-kit check. |
| Compliance guardrails | every run | `ci/check_compliance.py`: catalog labels (60 characters, no IBM Cloud, company name or pricing), no `@ibm.com` addresses or internal IBM hosts, no former name in user-facing text. |
| Workplane Broker Tests | `teamspace-broker/` | Same as above. |
| Browser smoke & accessibility | app or Workplane `src/`, `public/`, `ci/e2e/` | Headless Chromium with Playwright and axe-core, installed in the job only. `smoke.mjs` loads Workplane (`DEMO_MODE`) in light, dark and the High contrast theme, and the Clubhouse studio (local storage, mock watsonx.ai, launch link) in light and dark, at 360, 768 and 1440 px, then opens every drawer and tab. Fails on console or page errors, serious or critical axe findings (WCAG 2.2 A/AA; enhanced 7:1 contrast in High contrast) not listed in `ci/e2e/axe-baseline.json` (empty), controls under 44 × 44 px, and missing or covered focus rings. `keyboard.mjs` then checks keyboard flows (Enter opens each drawer, focus stays in, Escape returns focus), header stability across views, reduced motion, reflow at 320/640 px, text spacing, forced colors, Home cards that never trap scrolling, drag reorder and tabless drawer spacing. See [Accessibility](accessibility.md). Screenshots are uploaded as an artifact. |
| MCP conformance | Workplane `src/`, `ci/mcp/` | The official Python `mcp` SDK, 1.x and 2.x, runs initialize, tools, prompts, resources and call_tool against a local Workplane (`ci/mcp/conformance.py`), then the real SDK clients with a static key and with MCP OAuth sign-in against a production-mode Workplane (`test/mcp-python-sdk.test.js`, `test/mcp-oauth-python.test.js`). |
| Catalog Manifest & SVG Validation | catalog, solutions, modules | `ci/validate_catalog.py` (Terraform parity per flavor, paid add-on rules), SVG well-formedness, App ID logo firewall, starter-template manifests. |
| Docs links | `*.md` | Relative links and `#anchors` (offline). External links run nightly and only report (`ci/check_links.py --external`). |
| Terraform Format, Validate, Test & Lock | `solutions/`, `modules/`, `starter-templates/` | `fmt`, `validate`, lock file. For each solution, a plan-only `terraform test` per catalog flavor with mocked providers, plus hand-written tests, for example that a redeploy keeps the launch link, that passkey sign-in creates nothing of App ID, and that changing the sign-in method issues a new launch link (`ci/tftest/`). Real applies and destroys of the AI project's modules against a fake watsonx (`ci/tftest/check_cleanup.sh`). |
| OpenTofu 1.10 and 1.13 (init, validate, fmt) | `solutions/`, `modules/`, `starter-templates/`, `ci/tftest/` | `ci/tftest/check_opentofu.sh`: `tofu init -backend=false`, `tofu validate` and `tofu fmt -check` for every solution and shared module, so the Terraform keeps working with OpenTofu. See [OpenTofu](#opentofu). |
| TFLint, Checkov (soft fail), Go vet | Terraform / `tests/` | Unchanged. |
| Pre-commit hooks (IBM TIM) | every PR | fmt, validate, tflint, trivy, checkov, detect-secrets (line-drift tolerant, see below), shellcheck, hadolint, catalog. |
| SBOM & Trivy image scan | PRs touching an app, tags, nightly | CycloneDX SBOM and a Trivy scan, uploaded to the Security tab. |

## OpenTofu

The Terraform works with OpenTofu as well as Terraform. IBM Cloud Projects and Schematics still run Terraform 1.14.9, so the Terraform job stays the gate for what ships; the OpenTofu job only has to keep passing. `ci/tftest/check_opentofu.sh` runs on a scratch copy of `solutions/` and `modules/`, so nothing is written back:

- **Lock files:** the committed `.terraform.lock.hcl` files name `registry.terraform.io`, so `tofu` can't use them (`-lockfile=readonly` fails with "Provider dependency changes detected"). The copy has none; `tofu` resolves the same pinned versions from `registry.opentofu.org` (IBM-Cloud/ibm, hashicorp/random, hashicorp/time, hashicorp/http, Mastercard/restapi). Terraform and Schematics keep using the committed locks.
- **watsonx.ai module:** `terraform-ibm-modules/watsonx-ai/ibm` is not in the OpenTofu registry (other IBM modules are). The copy fetches the same pinned version from its GitHub release tag. Remove the rewrite in the script once the registry lists the module.
- **Not run with OpenTofu:** `terraform test`. The plan tests in `ci/tftest/` use Terraform 1.14 test syntax (`override_during`, `run.<name>` outputs inside conditions) that `tofu test` reads differently, so they stay on Terraform.
- Locally: install `tofu`, then `ci/tftest/check_opentofu.sh`.

## Coverage floors

Measured with Node's built-in coverage (`ci/node-coverage.sh <dir> <lines> <branches> <functions>`). Each job's summary shows the totals and the per-file table.

| Suite | Lines | Branches | Functions | Floor (L/B/F) |
| --- | --- | --- | --- | --- |
| `app/` | 93.4 | 82.6 | 93.5 | 88 / 77 / 88 |
| `team-console-app/` | 91.8 | 77.2 | 84.3 | 87 / 72 / 79 |
| `teamspace-broker/` | 97.0 | 84.9 | 91.8 | 92 / 80 / 86 |

The floors sit about five points below the measured numbers, so normal changes pass and a big drop fails. Raise them as coverage grows.

## Secret scanning without line-number churn

IBM detect-secrets matches findings to `.secrets.baseline` by file and hashed secret, not by line. The stock hook still rewrote the baseline and failed whenever a known false positive moved, for example after an edit near the top of `ibm_catalog.json` or `app.js`. `ci/detect-secrets-hook.sh` is now the hook's entry. It runs the same scan against a temporary copy of the baseline and treats "only line numbers changed" as a pass. A new or unaudited secret still fails.

- `ci/secrets-baseline.sh` refreshes the baseline. It rescans with the hook's own detect-secrets and the same exclusions (vendored Carbon, `da-kit.json`, `package-lock.json`, `go.sum`), keeps every audit decision and pins `generated_at`, so two runs give the same file. Run it when you add a reviewed false positive, then `detect-secrets audit .secrets.baseline`. You don't need it when lines merely move.
- For test fixtures and examples, prefer an inline `pragma: allowlist secret` comment over a baseline entry.

## Running locally

```sh
ci/node-coverage.sh team-console-app 87 72 79
cd ci/e2e && npm ci && npx playwright install chromium && node smoke.mjs && node keyboard.mjs   # or: THEMES=light VIEWPORTS=1440 node smoke.mjs workplane
python3 -m pip install 'mcp<2' && python3 ci/mcp/conformance.py http://127.0.0.1:8181/mcp   # Workplane on :8181 with DEMO_MODE=true
python3 ci/tftest/flavor_tests.py solutions/quickstart && cd solutions/quickstart && terraform init -backend=false && terraform test -test-directory=tftest-ci
python3 ci/check_links.py [--external]
```

When you fix an accessibility finding, delete its entry from `ci/e2e/axe-baseline.json`. The smoke test warns about entries that no longer match anything.
