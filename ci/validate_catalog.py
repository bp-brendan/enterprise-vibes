#!/usr/bin/env python3
"""Check ibm_catalog.json against the Terraform of every flavor, plus the add-on dependency rules.

Run from the repository root (CI and the validate_ibm_catalog_json pre-commit hook both do):

    python3 ci/validate_catalog.py

Checks:
- every flavor's configuration keys equal the variables in its working_directory, and its outputs equal the
  Terraform outputs (flavors may share a working_directory and differ only in default_value);
- no duplicate configuration or output keys, and every preset default_value is one of the input's options;
- dependency input_mapping only names inputs and outputs that exist (on both sides when the dependency is a
  product in this file; on our side for IBM's own deployable architectures);
- paid add-ons (PAID_ADDONS) are optional, off by default, and offered only on the flavors listed for them:
  never on Quickstart;
- every flavor, starter templates included, sets the same terraform_version, on a minor version IBM Cloud Schematics
  still runs (TERRAFORM_SUPPORT); it warns well before that version's end dates;
- every starter template in starter-templates/<name>/ has the same input/output parity with its own ibm_catalog.json;
- image inputs (IMAGE_INPUTS) have an empty default in the catalog and in Terraform, so catalog updates never
  keep a pinned image, and each release.tf release_version matches its changelog (and package.json);
- each product's version equals the release_version it deploys (the add-ons follow Clubhouse's);
- watsonx.ai model presets and defaults are models the app supports (IBM withdraws models over time);
- the Clubhouse release notes links and the image tag named in its docs match release.tf;
- placeholder dependency IDs (TODO-...) fail: offer an add-on only once it is listed and has a real offering ID
  (see docs/catalog-listing/isv-publishing-runbook.md).
"""

import datetime
import json
import os
import re
import sys

CATALOG = "ibm_catalog.json"
STARTERS = "starter-templates"

# Add-on product name -> the main-product flavors allowed to offer it. Paid add-ons must stay optional and off
# by default, and are never offered on the $0 Quickstart flavor. The DevSecOps add-on is not listed yet, so no flavor
# offers it; add "carbon" and "internal-tools" here with its real offering ID once it is.
PAID_ADDONS = {
    "enterprise-vibes-devsecops": set(),
}
NEVER_OFFER_PAID_ADDONS_ON = {"quickstart"}

# Image inputs must default to "" so the image follows release.tf's release_version. IBM Cloud catalog updates
# keep a workspace's stored hidden inputs, so a pinned default would keep running the old image after an update.
IMAGE_INPUTS = {"app_image_reference"}

# Variables kept in Terraform but left out of a product's catalog flavors on purpose: the Workplane subscription
# inputs stay off the catalog until the workplane service and its broker are live in the IBM Cloud catalog
# (enabling them before then fails the deploy). Terraform defaults (false, "free") apply.
CATALOG_OMITTED_VARS = {"team-console": {"workplane_plan", "create_service_instance"}}
# Terraform minor version -> (last day new Schematics workspaces can use it, last day Schematics runs any job on it,
# destroy included). From https://cloud.ibm.com/docs/schematics?topic=schematics-deprecate-tf-version (read
# 2026-12-15; IBM changes these dates as versions are released). Versions offered now, with patch numbers:
# https://schematics.cloud.ibm.com/v1/version
TERRAFORM_SUPPORT = {
    "1.12": ("2026-07-31", "2027-01-29"),
    "1.13": ("2027-11-30", "2028-05-29"),
    "1.14": ("2028-05-31", "2028-11-30"),
}
TERRAFORM_WARN_DAYS = 180
# release.tf -> (changelog whose newest "## vX.Y.Z" heading must match, package.json that must match or None)
RELEASE_FILES = {
    "modules/team-console-core/release.tf": ("team-console-app/CHANGELOG.md", "team-console-app/package.json"),
    "solutions/quickstart/release.tf": ("CHANGELOG.md", None),
}
# Product name -> the release.tf its version follows. The add-ons have no release of their own: they ship with Clubhouse.
PRODUCT_RELEASES = {
    "enterprise-vibes": "solutions/quickstart/release.tf",
    "enterprise-vibes-saml-sso": "solutions/quickstart/release.tf",
    "enterprise-vibes-devsecops": "solutions/quickstart/release.tf",
    "team-console": "modules/team-console-core/release.tf",
}

# Terraform folder -> the app source that lists the watsonx.ai models it supports (id: '...').
MODEL_SOURCES = {
    "solutions/quickstart": "app/src/watsonx.js",
    "solutions/team-console": "team-console-app/src/services/watsonx.js",
}
MODEL_INPUT = "watsonx_ai_model_id"
# Docs that name the Clubhouse image tag; each must name the current release.
IMAGE_TAG_DOCS = ["README.md", "AGENTS.md", "docs/catalog-listing/security-and-compliance.md",
                  "reference-architectures/enterprise-vibes-architecture.md"]


def supported_models(workdir):
    with open(MODEL_SOURCES[workdir]) as f:
        src = f.read()
    block = re.search(r"export const SUPPORTED_(?:GRANITE_)?MODELS = \[(.*?)\n\];", src, re.S)
    return set(re.findall(r"\bid: '([^']+)'", block.group(1))) if block else set()


def check_models(catalog, failures):
    for workdir, source in MODEL_SOURCES.items():
        models = supported_models(workdir)
        if not models:
            failures.append(f"{source}: could not read the supported watsonx.ai models")
            continue
        presets = []
        with open(os.path.join(workdir, "variables.tf")) as f:
            m = re.search(r'variable "%s" \{.*?\n\s*default\s*=\s*"([^"]*)"' % MODEL_INPUT, f.read(), re.S)
        if m:
            presets.append((f"{workdir}/variables.tf", m.group(1)))
        for product in catalog["products"]:
            for flavor in product["flavors"]:
                if flavor["working_directory"] != workdir:
                    continue
                presets += [(f'{product["name"]}/{flavor["name"]}', c.get("default_value"))
                            for c in flavor.get("configuration", []) if c["key"] == MODEL_INPUT]
        for where, model in presets:
            if model not in models:
                failures.append(f"{where}: {MODEL_INPUT} {model!r} is not a model {source} supports {sorted(models)}")


def check_release_mentions(catalog, failures):
    """The Clubhouse version people read (release notes links, image tag in the docs) is the one that deploys."""
    with open("solutions/quickstart/release.tf") as f:
        version = re.search(r'release_version\s*=\s*"([\d.]+)"', f.read()).group(1)
    for product in catalog["products"]:
        for flavor in product["flavors"]:
            if flavor["working_directory"] == "solutions/quickstart" and not flavor["release_notes_url"].endswith(f"/v{version}"):
                failures.append(f'{product["name"]}/{flavor["name"]}: release_notes_url must end with /v{version}')
    for path in IMAGE_TAG_DOCS:
        with open(path) as f:
            tags = set(re.findall(r"ghcr\.io/bp-brendan/enterprise-vibes:v(\d+\.\d+\.\d+)", f.read()))
        if tags != {version}:
            failures.append(f"{path}: names image tag(s) {sorted(tags)}, but release.tf deploys v{version}")


def check_image_defaults_and_versions(failures):
    for path in [p for p in RELEASE_FILES] + ["solutions/team-console/variables.tf", "solutions/quickstart/variables.tf",
                                              "modules/team-console-core/variables.tf"]:
        if path.endswith("variables.tf"):
            text = open(path).read()
            for key in IMAGE_INPUTS:
                m = re.search(r'variable "%s" \{.*?\n\s*default\s*=\s*"([^"]*)"' % key, text, re.S)
                if not m or m.group(1) != "":
                    failures.append(f'{path}: variable {key} must default to "" (the image follows release.tf)')
            continue
        changelog, pkg = RELEASE_FILES[path]
        m = re.search(r'release_version\s*=\s*"(\d+\.\d+\.\d+)"', open(path).read())
        released = re.search(r"^## v(\d+\.\d+\.\d+)\s*$", open(changelog).read(), re.M)
        if not m or not released or m.group(1) != released.group(1):
            failures.append(f"{path}: release_version {m and m.group(1)} must match the newest {changelog} release "
                            f"{released and released.group(1)}")
        if pkg and m and json.load(open(pkg)).get("version") != m.group(1):
            failures.append(f"{pkg}: version must equal {path} release_version {m.group(1)}")


def check_product_versions(catalog, failures):
    """Each product's catalog version is the release it deploys. IBM's Add product takes this field as the version when a
    product is added to another catalog, so a stale one can't be corrected there."""
    for product in catalog["products"]:
        path = PRODUCT_RELEASES.get(product["name"])
        if not path:
            failures.append(f'{product["name"]}: add it to PRODUCT_RELEASES with the release.tf its version follows')
            continue
        with open(path) as f:
            release = re.search(r'release_version\s*=\s*"([\d.]+)"', f.read()).group(1)
        if product.get("version") != release:
            failures.append(f'{product["name"]}: version {product.get("version")} must equal {path} release_version {release}')


def check_terraform_versions(catalog, failures, warnings, today=None):
    """One supported terraform_version everywhere: the catalog gives it to each new Schematics workspace."""
    today = today or datetime.date.today()
    flavors = [(f'{p["name"]}/{f["name"]}', f) for p in catalog["products"] for f in p["flavors"]]
    for name in sorted(os.listdir(STARTERS)) if os.path.isdir(STARTERS) else []:
        path = os.path.join(STARTERS, name, "ibm_catalog.json")
        if os.path.isfile(path):
            with open(path) as f:
                flavors += [(f'{path}: {p["name"]}/{fl["name"]}', fl) for p in json.load(f)["products"] for fl in p["flavors"]]
    used = {}
    for label, flavor in flavors:
        version = flavor.get("terraform_version")
        if not version:
            failures.append(f"{label}: terraform_version is missing")
        else:
            used.setdefault(version, []).append(label)
    if len(used) > 1:
        failures.append("terraform_version differs between flavors: "
                        + "; ".join(f'{v} ({", ".join(labels)})' for v, labels in sorted(used.items())))
    for version in sorted(used):
        m = re.fullmatch(r"(\d+\.\d+)\.\d+", version)
        if not m or m.group(1) not in TERRAFORM_SUPPORT:
            failures.append(f"terraform_version {version} must be a full version whose minor is in TERRAFORM_SUPPORT "
                            "(ci/validate_catalog.py); add its Schematics end dates there")
            continue
        create_end, run_end = map(datetime.date.fromisoformat, TERRAFORM_SUPPORT[m.group(1)])
        if today > run_end:
            failures.append(f"terraform_version {version} is retired: Schematics stopped running it after {run_end}")
        elif today >= create_end - datetime.timedelta(days=TERRAFORM_WARN_DAYS):
            warnings.append(f"terraform_version {version}: IBM's schedule ends new Schematics workspaces after "
                            f"{create_end} and all jobs, destroy included, after {run_end}; move to a newer version")


def terraform_names(workdir):
    tf_vars, tf_outs = set(), set()
    for fn in sorted(os.listdir(workdir)):
        if not fn.endswith(".tf"):
            continue
        with open(os.path.join(workdir, fn)) as f:
            src = f.read()
        tf_vars |= set(re.findall(r'^variable\s+"([^"]+)"', src, re.M))
        tf_outs |= set(re.findall(r'^output\s+"([^"]+)"', src, re.M))
    return tf_vars, tf_outs


def check_starter_templates(failures):
    """Each starter template (starter-templates/<name>/) is its own catalog-importable product: same parity checks."""
    checked = 0
    for name in sorted(os.listdir(STARTERS)) if os.path.isdir(STARTERS) else []:
        path = os.path.join(STARTERS, name, "ibm_catalog.json")
        if not os.path.isfile(path):
            continue
        with open(path) as f:
            starter = json.load(f)
        for product in starter["products"]:
            for flavor in product["flavors"]:
                workdir = os.path.normpath(os.path.join(STARTERS, name, flavor["working_directory"]))
                tf_vars, tf_outs = terraform_names(workdir)
                cfg = {c["key"] for c in flavor.get("configuration", [])}
                outs = {o["key"] for o in flavor.get("outputs", [])}
                label = f'{path}: {product["name"]}/{flavor["name"]}'
                if cfg != tf_vars:
                    failures.append(f"{label}: configuration/variables mismatch {sorted(cfg ^ tf_vars)}")
                if outs != tf_outs:
                    failures.append(f"{label}: outputs mismatch {sorted(outs ^ tf_outs)}")
                if len(flavor.get("short_description", "")) > 130:
                    failures.append(f"{label}: short_description is over 130 characters")
                checked += 1
                print(f"{label}: {len(cfg)} variables, {len(outs)} outputs")
    return checked


def main():
    with open(CATALOG) as f:
        catalog = json.load(f)

    failures, warnings = [], []
    products = {p["name"]: p for p in catalog["products"]}
    checked = check_starter_templates(failures)
    check_image_defaults_and_versions(failures)
    check_product_versions(catalog, failures)
    check_models(catalog, failures)
    check_release_mentions(catalog, failures)

    for product in catalog["products"]:
        for flavor in product["flavors"]:
            name = f'{product["name"]}/{flavor["name"]}'
            workdir = flavor["working_directory"]
            if not os.path.isdir(workdir):
                failures.append(f"{name}: working_directory {workdir} does not exist")
                continue
            tf_vars, tf_outs = terraform_names(workdir)
            omitted = CATALOG_OMITTED_VARS.get(product["name"], set())
            tf_vars = tf_vars - omitted
            cfg = [c["key"] for c in flavor.get("configuration", [])]
            for key in sorted(omitted & set(cfg)):
                failures.append(f"{name}: {key} must stay out of the catalog until its service is live")
            outs = [o["key"] for o in flavor.get("outputs", [])]
            for kind, keys in (("configuration", cfg), ("outputs", outs)):
                dupes = {k for k in keys if keys.count(k) > 1}
                if dupes:
                    failures.append(f"{name}: duplicate {kind} keys {sorted(dupes)}")
            # Flavors may share a working_directory and differ only in default_value (e.g. carbon presets
            # design_system); every preset must still be one of the input's listed options.
            for c in flavor.get("configuration", []):
                if c["key"] in IMAGE_INPUTS and c.get("default_value", "") != "":
                    failures.append(f'{name}: {c["key"]} must have an empty default_value (pinned images survive '
                                    "catalog updates); the image follows release.tf")
                opts = [o["value"] for o in c.get("options", [])]
                if opts and c.get("default_value") is not None and c["default_value"] not in opts:
                    failures.append(f'{name}: {c["key"]} default_value {c["default_value"]!r} not in options {opts}')
            if set(cfg) != tf_vars:
                failures.append(f"{name}: configuration/variables mismatch {sorted(set(cfg) ^ tf_vars)}")
            if set(outs) != tf_outs:
                failures.append(f"{name}: outputs mismatch {sorted(set(outs) ^ tf_outs)}")

            deps = flavor.get("dependencies", [])
            if deps and not flavor.get("dependency_version_2"):
                failures.append(f"{name}: has dependencies but not dependency_version_2: true")
            for dep in deps:
                dname = dep.get("name", "?")
                for field in ("catalog_id", "id"):
                    if str(dep.get(field, "")).startswith("TODO"):
                        failures.append(f"{name}: dependency {dname} {field} is a placeholder ({dep[field]}); offer it "
                                        "only once the product is listed and has a real ID")
                # Inputs and outputs named by the mapping.
                target = products.get(dname)
                target_flavors = [f for f in (target or {}).get("flavors", []) if f["name"] in dep.get("flavors", [])]
                if target is not None and not target_flavors:
                    failures.append(f"{name}: dependency {dname} lists no flavor that exists in {dname}")
                for m in dep.get("input_mapping", []):
                    vi = m.get("version_input")
                    if vi is not None and vi not in cfg:
                        failures.append(f"{name}: dependency {dname} maps unknown version_input {vi!r}")
                    for tf in target_flavors:
                        tcfg = {c["key"] for c in tf.get("configuration", [])}
                        touts = {o["key"] for o in tf.get("outputs", [])}
                        if "dependency_input" in m and m["dependency_input"] not in tcfg:
                            failures.append(f'{name}: {dname}/{tf["name"]} has no input {m["dependency_input"]!r}')
                        if "dependency_output" in m and m["dependency_output"] not in touts:
                            failures.append(f'{name}: {dname}/{tf["name"]} has no output {m["dependency_output"]!r}')
                # Paid add-ons: optional, off by default, only where allowed.
                if dname in PAID_ADDONS:
                    if flavor["name"] in NEVER_OFFER_PAID_ADDONS_ON or flavor["name"] not in PAID_ADDONS[dname]:
                        failures.append(f"{name}: paid add-on {dname} must not be offered on this flavor")
                    if dep.get("optional") is not True or dep.get("on_by_default") is not False:
                        failures.append(f"{name}: paid add-on {dname} must be optional and off by default")
            checked += 1
            print(f"{name}: {len(cfg)} variables, {len(outs)} outputs, {len(deps)} dependencies")

    check_terraform_versions(catalog, failures, warnings)

    # Every allowed flavor really offers its paid add-on (so the listing matches the docs).
    for addon, allowed in PAID_ADDONS.items():
        if addon not in products:
            failures.append(f"paid add-on product {addon} is missing from {CATALOG}")
            continue
        for product in catalog["products"]:
            for flavor in product["flavors"]:
                if flavor["name"] in allowed and product["name"] != addon:
                    if not any(d.get("name") == addon for d in flavor.get("dependencies", [])):
                        failures.append(f'{product["name"]}/{flavor["name"]}: expected optional add-on {addon}')

    for w in warnings:
        print(f"::warning file={CATALOG}::{w}" if os.environ.get("GITHUB_ACTIONS") else f"warning: {w}")
    if failures:
        print("\n".join(failures))
        return 1
    print(f"Validated {checked} flavor(s) cleanly.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
