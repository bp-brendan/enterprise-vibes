#!/usr/bin/env python3
"""Compliance and Partner Center guardrails (see AGENTS.md).

- Catalog display labels (product and flavor labels, feature titles) are at most 60 characters and never contain
  "IBM Cloud", "Best Practice", "$" or "paid".
- No @ibm.com addresses or internal IBM hosts in tracked files (allowlist below).
- No former product names ("Team Console", "Teamspace") in user-facing strings. Internal identifiers that keep the
  old name (the "teamspace" Partner Center service, the teamspace-broker folder) are lowercase and not matched;
  CHANGELOGs keep history and a line that says "formerly", "former name" or "legacy" is a migration note.
"""
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LABEL_MAX = 60
LABEL_BANNED = re.compile(r"IBM Cloud|Best Practice|\$|\bpaid\b", re.I)
INTERNAL = re.compile(
    r"(?<![\w.%+/-])[A-Za-z0-9._%+-]+@(?:[a-z0-9-]+\.)*ibm\.com\b"  # @ibm.com, @us.ibm.com (not URL userinfo)
    r"|\bw3[a-z0-9-]*\.ibm\.com\b"  # w3 intranet
    r"|\bgithub\.ibm\.com\b|\bibm\.box\.com\b"
    r"|\b[a-z0-9.-]*\.test\.cloud\.ibm\.com\b",
    re.I,
)
# Files allowed to mention an internal host: detect-secrets' default plugin config, and this checker.
INTERNAL_ALLOW = {".secrets.baseline", "ci/check_compliance.py"}
# User-facing places where the former name must not appear (CHANGELOGs keep history; code may migrate old values).
USER_FACING = (
    "ibm_catalog.json", "README.md", "AGENTS.md", "SECURITY.md", "docs/", "app/public/", "examples/",
    "team-console-app/public/", "team-console-app/config/", "team-console-app/src/", "team-console-app/default-skills/",
    "teamspace-broker/src/", "teamspace-broker/README.md", "solutions/", "modules/", "starter-templates/",
)
USER_FACING_SKIP = {
    "docs/ci.md",  # names CI job ids, not product copy
    "team-console-app/src/iam.js",  # synced from da-kit (ci/check-da-kit.mjs); a code comment, not copy
}
FORMER_NAMES = (re.compile(r"Team Console", re.I), re.compile(r"Teamspace"))  # lowercase teamspace = internal ids
MIGRATION_NOTE = re.compile(r"formerly|former names?|legacy", re.I)


def tracked_files():
    out = subprocess.run(["git", "ls-files", "-z"], cwd=ROOT, capture_output=True, check=True).stdout
    return [f for f in out.decode().split("\0") if f]


def check_labels(failures):
    catalog = json.loads((ROOT / "ibm_catalog.json").read_text())
    for product in catalog.get("products", []):
        labels = [(f"{product['name']} label", product.get("label", ""))]
        labels += [(f"{product['name']} feature", f.get("title", "")) for f in product.get("features", [])]
        for flavor in product.get("flavors", []):
            where = f"{product['name']}/{flavor['name']}"
            labels.append((f"{where} label", flavor.get("label", "")))
            labels += [(f"{where} feature", f.get("title", "")) for f in flavor.get("architecture", {}).get("features", [])]
        for where, text in labels:
            if len(text) > LABEL_MAX:
                failures.append(f"ibm_catalog.json: {where} is over {LABEL_MAX} characters: {text!r}")
            if LABEL_BANNED.search(text):
                failures.append(f"ibm_catalog.json: {where} names IBM Cloud, the company or pricing: {text!r}")


def check_files(failures):
    for rel in tracked_files():
        path = ROOT / rel
        if not path.is_file() or path.is_symlink():
            continue
        try:
            text = path.read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError):
            continue
        if rel not in INTERNAL_ALLOW:
            for n, line in enumerate(text.splitlines(), 1):
                m = INTERNAL.search(line)
                if m:
                    failures.append(f"{rel}:{n}: internal IBM address or host {m.group(0)!r}")
        if rel.startswith(USER_FACING) and rel not in USER_FACING_SKIP and "CHANGELOG" not in rel:
            for n, line in enumerate(text.splitlines(), 1):
                if MIGRATION_NOTE.search(line):
                    continue
                for pattern in FORMER_NAMES:
                    m = pattern.search(line)
                    if m:
                        failures.append(f"{rel}:{n}: former name {m.group(0)!r} in user-facing text")


def main():
    failures = []
    check_labels(failures)
    check_files(failures)
    for f in failures:
        print(f"error: {f}")
    if failures:
        print(f"{len(failures)} compliance problem(s). See AGENTS.md, Compliance and Partner Center guardrails.")
        return 1
    print("Compliance guardrails: OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
