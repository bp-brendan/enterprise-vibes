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
SKIP = {"ibmcloud_api_key"}  # supplied by Projects at deploy time; mocks stand in here


def hcl(value):
    # JSON is valid HCL for strings, numbers, bools, lists and objects (HCL accepts ':' in object constructors).
    return json.dumps(value)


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
            runs.append(f'run "{run_name}" {{\n  command = plan\n{providers_block}\n  variables {{\n{body}\n  }}\n}}\n')
    if not runs:
        sys.exit(f"no ibm_catalog.json flavor uses {sol}")
    out_dir = os.path.join(ROOT, sol, "tftest-ci")
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, "flavors.tftest.hcl"), "w") as f:
        f.write(open(mocks).read() + "\n" + "\n".join(runs))
    # Hand-written tests beside mocks.hcl (ci/tftest/<solution>/*.tftest.hcl) run with the same mocks.
    for name in sorted(os.listdir(os.path.dirname(mocks))):
        if name.endswith(".tftest.hcl"):
            with open(os.path.join(out_dir, name), "w") as f:
                f.write(open(mocks).read() + "\n" + open(os.path.join(os.path.dirname(mocks), name)).read())
    print(f"{sol}: {len(runs)} flavor run(s)")


if __name__ == "__main__":
    main(sys.argv[1])
