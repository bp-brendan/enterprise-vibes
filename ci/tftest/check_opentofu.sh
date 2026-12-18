#!/usr/bin/env bash
# Proves the Terraform also works with OpenTofu: `tofu init -backend=false`, `tofu validate` and `tofu fmt -check`
# for every solution and shared module. The `terraform test` files (ci/tftest) stay Terraform-only: they use
# Terraform 1.14 test syntax (override_during, run outputs in conditions) that `tofu test` doesn't read.
# Runs on a scratch copy, so the repo's .terraform.lock.hcl files (which Terraform and Schematics use, and which
# name registry.terraform.io) are never read or written, and the module source is never changed in the repo.
# One difference: the watsonx.ai module (terraform-ibm-modules/watsonx-ai/ibm) is not in the OpenTofu registry yet,
# so the copy fetches the same pinned version from its GitHub release tag instead. Usage: ci/tftest/check_opentofu.sh
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
command -v tofu >/dev/null || { echo "tofu is not installed" >&2; exit 2; }
tofu version | head -1

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
tar --exclude=.git --exclude=node_modules --exclude=.terraform --exclude='.terraform.lock.hcl' -cf - solutions modules | tar -xf - -C "$work"
cd "$work"

fail=0
roots=(solutions/quickstart solutions/saml-sso solutions/devsecops-addon solutions/team-console modules/team-console-core modules/saml-sso modules/watsonx-project modules/watsonx-project/cleanup)

# Format check first, on the files as committed (the module source is patched below).
for d in "${roots[@]}"; do
  tofu fmt -check -recursive -diff "$d" || { echo "::error::tofu fmt found changes in $d"; fail=1; }
done

# Same pinned module version, fetched from GitHub when the OpenTofu registry doesn't list it.
while IFS= read -r f; do
  ver="$(grep -A2 'terraform-ibm-modules/watsonx-ai/ibm"' "$f" | sed -n 's/.*version *= *"\([^"]*\)".*/\1/p' | head -1)"
  sed -i.bak -E "s#source( *)= *\"terraform-ibm-modules/watsonx-ai/ibm\"#source\1= \"git::https://github.com/terraform-ibm-modules/terraform-ibm-watsonx-ai.git?ref=v${ver}\"#; /git::.*watsonx-ai/{n;/^ *version *=/d;}" "$f"
  rm -f "$f.bak"
done < <(grep -rl 'source *= *"terraform-ibm-modules/watsonx-ai/ibm"' --include=*.tf solutions modules)

for d in "${roots[@]}"; do
  echo "::group::tofu $d"
  ( cd "$d"
    for try in 1 2 3; do
      tofu init -backend=false -input=false && break
      [ "$try" != 3 ] || exit 1
      sleep 20
    done
    tofu validate ) || { echo "::error::OpenTofu check failed in $d"; fail=1; }
  echo "::endgroup::"
done

exit "$fail"
