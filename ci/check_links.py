#!/usr/bin/env python3
"""Check links in the repo's Markdown files.

Default (offline, every PR): relative links must point at a file or folder in the repo, and #anchors into
Markdown files must match a heading. With --external (nightly only): http(s) links must answer below 400
(403/429 and timeouts only warn, since many sites refuse CI clients).
"""

import argparse
import concurrent.futures
import os
import re
import subprocess
import sys
import urllib.parse
import urllib.request

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
LINK = re.compile(r"(?<!!)\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+\"[^\"]*\")?\s*\)|^\s*\[[^\]]+\]:\s*(\S+)", re.M)
IMAGE = re.compile(r"!\[[^\]]*\]\(\s*<?([^)\s>]+)>?")
FENCE = re.compile(r"```.*?```", re.S)
CODE = re.compile(r"```.*?```|`[^`\n]*`", re.S)
SKIP_HOSTS = ("localhost", "127.0.0.1", "example.com", "example.org", "corp.example")


def md_files():
    out = subprocess.run(["git", "ls-files", "*.md"], cwd=ROOT, capture_output=True, text=True, check=True).stdout
    return [f for f in out.splitlines() if f and "node_modules/" not in f]


def slug(heading):
    h = re.sub(r"<[^>]+>|[`*~]|\[([^\]]*)\]\([^)]*\)", r"\1", heading.strip().lower())
    h = re.sub(r"[^\w\- ]", "", h, flags=re.U)
    return h.replace(" ", "-")


_anchors = {}


def anchors(path):
    if path not in _anchors:
        found, seen = set(), {}
        try:
            text = FENCE.sub("", open(path, encoding="utf-8").read())
        except OSError:
            text = ""
        for m in re.finditer(r"^#{1,6}\s+(.+?)\s*#*\s*$", text, re.M):
            s = slug(m.group(1))
            n = seen.get(s, 0)
            seen[s] = n + 1
            found.add(s if n == 0 else f"{s}-{n}")
        found.update(re.findall(r"<a\s+(?:name|id)=\"([^\"]+)\"", text))
        _anchors[path] = found
    return _anchors[path]


def links(path):
    text = CODE.sub("", open(os.path.join(ROOT, path), encoding="utf-8").read())
    for m in LINK.finditer(text):
        yield m.group(1) or m.group(2)
    for m in IMAGE.finditer(text):
        yield m.group(1)


def check_local(src, target, errors):
    if target.startswith(("mailto:", "tel:")) or re.match(r"^[a-z][a-z0-9+.-]*:", target, re.I):
        return
    target = urllib.parse.unquote(target)
    path, _, frag = target.partition("#")
    base = os.path.dirname(os.path.join(ROOT, src))
    full = os.path.normpath(os.path.join(ROOT, path.lstrip("/")) if path.startswith("/") else os.path.join(base, path)) if path else os.path.join(ROOT, src)
    if not full.startswith(ROOT) or not os.path.exists(full):
        errors.append(f"{src}: broken link {target}")
        return
    if frag and full.endswith(".md") and not frag.startswith(("L", "user-content-")) and frag.lower() not in anchors(full):
        errors.append(f"{src}: missing anchor #{frag} in {os.path.relpath(full, ROOT)}")


def check_url(url):
    req = urllib.request.Request(url, method="GET", headers={"User-Agent": "Mozilla/5.0 (link-check; CI)"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return url, r.status
    except urllib.error.HTTPError as e:
        return url, e.code
    except Exception as e:  # DNS, TLS, timeout
        return url, f"{type(e).__name__}"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--external", action="store_true", help="also fetch http(s) links (network)")
    args = ap.parse_args()
    errors, warnings, urls = [], [], {}
    files = md_files()
    for f in files:
        for target in links(f):
            if target.startswith(("http://", "https://")):
                host = urllib.parse.urlparse(target).hostname or ""
                if not any(host == h or host.endswith("." + h) for h in SKIP_HOSTS) and "<" not in target:
                    urls.setdefault(target.split("#")[0], f)
            else:
                check_local(f, target, errors)
    print(f"Checked {len(files)} Markdown files; {len(urls)} distinct external links")
    if args.external:
        with concurrent.futures.ThreadPoolExecutor(16) as pool:
            for url, status in pool.map(check_url, sorted(urls)):
                if isinstance(status, int) and status < 400:
                    continue
                msg = f"{urls[url]}: {url} -> {status}"
                (warnings if status in (401, 403, 429) or not isinstance(status, int) else errors).append(msg)
    for w in warnings:
        print(f"::warning::{w}")
    for e in errors:
        print(f"::error::{e}")
    sys.exit(1 if errors else 0)


if __name__ == "__main__":
    main()
