#!/usr/bin/env python3
"""Write a plan-only `terraform test` file for one solution: its mocked providers plus one run per catalog flavor.

Each run sets the flavor's ibm_catalog.json default_value inputs, so a flavor whose prefilled inputs no longer
plan (a renamed variable, a failing validation or precondition) fails CI without IBM Cloud credentials.

  python3 ci/tftest/flavor_tests.py solutions/quickstart   # writes solutions/quickstart/tftest-ci/flavors.tftest.hcl
  cd solutions/quickstart && terraform init -backend=false && terraform test -test-directory=tftest-ci
"""

import json
import os
import re
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "../.."))
# Where the watsonx.ai project was in Terraform's state before the app looked after it (modules/watsonx-project).
PROJECT_PARENTS = {
    "solutions/quickstart": ["watsonx_ai", "configure_project"],
    "solutions/team-console": ["team_console_core", "watsonx_ai", "configure_project"],
}
# Sign-in method each edition must end up with: passkeys, except where company SSO is the point.
SIGNIN_METHODS = {("team-console", "sso-cbr"): "app-id"}
SKIP = {"ibmcloud_api_key"}  # supplied by Projects at deploy time; mocks stand in here


# App ID sign-in as releases before signin_method had it: no count on these, and a launch token without keepers.
EARLIER_APP = """
resource "random_string" "suffix" {
  length  = 4
  special = false
  upper   = false
}

resource "random_password" "bootstrap_token" {
  length  = 40
  special = false
}

resource "ibm_appid_application" "%(app)s" {
  tenant_id = "01234567-89ab-cdef-0123-456789abcdef"
  name      = "%(prefix)s-${random_string.suffix.result}-%(app)s-app"
  type      = "regularwebapp"
}
"""
EARLIER_SIGN_IN = {
    "solutions/quickstart": EARLIER_APP % {"app": "studio", "prefix": "evibes"} + """
resource "random_password" "admin_password" {
  length           = 20
  special          = true
  override_special = "!@#&*"
  min_lower        = 2
  min_upper        = 2
  min_numeric      = 2
  min_special      = 2
}
""",
    "solutions/team-console": EARLIER_APP % {"app": "console", "prefix": "teamcon"} + """
resource "ibm_iam_trusted_profile" "console" {
  name        = "teamcon-${random_string.suffix.result}-console-profile"
  description = "Zero-secret Trusted Profile assumed by the Workplane Code Engine app."
}

resource "ibm_iam_trusted_profile_policy" "console_appid" {
  profile_id  = ibm_iam_trusted_profile.console.id
  description = "Manage App ID login view customization and read SAML configuration for Company SSO sign-ins."
  roles       = ["Manager"]

  resources {
    service              = "appid"
    resource_instance_id = "01234567-89ab-cdef-0123-456789abcdef"
  }
}
""",
}


def hcl(value):
    # JSON is valid HCL for strings, numbers, bools, lists and objects (HCL accepts ':' in object constructors).
    return json.dumps(value)


def write_upgrade_test(sol, mocks, providers_block):
    """A state as an earlier release left it, then this release's plan on it. Only the plan's text says what happens to
    the project and to the App ID resources, so ci/tftest/check_upgrade.sh reads it."""
    parents = PROJECT_PARENTS[sol]
    out_dir = os.path.join(ROOT, sol, "tftest-upgrade")  # apart: its module needs an init of its own
    for depth in range(len(parents) + 1):
        folder = os.path.join(out_dir, "earlier", *parents[:depth])
        os.makedirs(folder, exist_ok=True)
        body = 'terraform {\n  required_providers {\n    ibm = {\n      source = "IBM-Cloud/ibm"\n    }\n    restapi = {\n      source = "Mastercard/restapi"\n    }\n  }\n}\n\n'
        if depth < len(parents):
            count = "" if parents[depth] == "team_console_core" else "\n  count  = 1"
            if parents[depth] == "watsonx_ai":
                body += 'resource "terraform_data" "watsonx_project_member" {\n  count = 1\n  triggers_replace = {\n    project_id = "b2549f22-7565-4193-9434-9b77e15757cc"\n    iam_id     = "iam-Profile-1"\n  }\n}\n\n'
            body += f'module "{parents[depth]}" {{\n  source = "./{parents[depth]}"{count}\n}}\n'
            if parents[depth] == "watsonx_ai":
                body += EARLIER_SIGN_IN[sol]
        else:
            body += 'resource "restapi_object" "configure_project" {\n  path = "/v2/projects"\n  data = "{}"\n}\n'
        with open(os.path.join(folder, "main.tf"), "w") as f:
            f.write(body)
    with open(os.path.join(out_dir, "upgrade.tftest.hcl"), "w") as f:
        f.write(
            open(mocks).read()
            + f"""
run "earlier_release" {{
  command   = apply
  state_key = "upgrade"

  providers = {{
    ibm     = ibm
    random  = random
    restapi = restapi
  }}

  module {{
    source = "./tftest-upgrade/earlier"
  }}
}}

run "upgrade_leaves_the_watsonx_project" {{
  command   = plan
  state_key = "upgrade"
{providers_block}
  variables {{
    signin_method               = "app-id"
    existing_appid_instance_crn = "crn:v1:bluemix:public:appid:us-south:a/0123456789abcdef0123456789abcdef:01234567-89ab-cdef-0123-456789abcdef::"
  }}
}}
"""
        )


def main(solution):
    sol = solution.rstrip("/")
    mocks = os.path.join(ROOT, "ci/tftest", os.path.basename(sol), "mocks.hcl")
    extra_path = os.path.join(os.path.dirname(mocks), "required.json")
    extra = json.load(open(extra_path)) if os.path.exists(extra_path) else {}
    providers = re.findall(r'^mock_provider\s+"(\w+)"', open(mocks).read(), re.M)
    # Pass the mocks on explicitly: a provider only a child module declares would otherwise not be mocked.
    provider_map = "".join(f"\n    {p} = {p}" for p in providers)
    providers_block = f"\n  providers = {{{provider_map}\n  }}\n" if providers else ""
    tf_vars = set()
    for name in os.listdir(os.path.join(ROOT, sol)):
        if name.endswith(".tf"):
            tf_vars |= set(re.findall(r'^variable\s+"(\w+)"', open(os.path.join(ROOT, sol, name)).read(), re.M))
    catalog = json.load(open(os.path.join(ROOT, "ibm_catalog.json")))
    runs = []
    for product in catalog["products"]:
        for flavor in product.get("flavors", []):
            if flavor.get("working_directory", "").rstrip("/") != sol:
                continue
            values = {}
            for cfg in flavor.get("configuration", []):
                key, val = cfg.get("key"), cfg.get("default_value")
                if key in SKIP or key not in tf_vars or val in (None, "__NOT_SET__"):
                    continue
                values[key] = val
            # required.json fills inputs the catalog leaves for the user to set (test values win).
            values.update({k: v for k, v in extra.items() if not k.startswith("_")})
            body = "\n".join(f"    {k} = {hcl(v)}" for k, v in sorted(values.items()))
            run_name = f'{product["name"]}_{flavor["name"]}'.replace("-", "_")
            check = ""
            if "signin_method" in tf_vars:
                method = SIGNIN_METHODS.get((product["name"], flavor["name"]), "passkey")
                tenant = ' && output.appid_tenant_id == ""' if method == "passkey" else ""  # app-id: known only after apply
                check = (f'\n  assert {{\n    condition     = output.signin_method == "{method}"{tenant}\n'
                         f'    error_message = "This edition must sign people in with {method}."\n  }}\n')
            runs.append(f'run "{run_name}" {{\n  command = plan\n{providers_block}\n  variables {{\n{body}\n  }}\n{check}}}\n')
    if not runs:
        sys.exit(f"no ibm_catalog.json flavor uses {sol}")
    out_dir = os.path.join(ROOT, sol, "tftest-ci")
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, "flavors.tftest.hcl"), "w") as f:
        f.write(open(mocks).read() + "\n" + "\n".join(runs))
    if sol in PROJECT_PARENTS:
        write_upgrade_test(sol, mocks, providers_block)
    # Hand-written tests beside mocks.hcl (ci/tftest/<solution>/*.tftest.hcl) run with the same mocks.
    for name in sorted(os.listdir(os.path.dirname(mocks))):
        if name.endswith(".tftest.hcl"):
            with open(os.path.join(out_dir, name), "w") as f:
                f.write(open(mocks).read() + "\n" + open(os.path.join(os.path.dirname(mocks), name)).read())
    print(f"{sol}: {len(runs)} flavor run(s)")


if __name__ == "__main__":
    main(sys.argv[1])
