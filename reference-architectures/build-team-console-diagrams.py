#!/usr/bin/env python3
"""Generate clean functional-block SVG architectural diagrams for Team Console free flavors."""
import os
import sys
from xml.sax.saxutils import escape as e

OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.dirname(__file__) or "."

BLOCKS = [
    ("1. Shared Context for AI Agents", "#8a3ffc",
     ["Read-only MCP server, Team Skills &", "Agent Kit for Bob, Claude & Cursor."],
     [("Built into Team Console", "$0 \u00b7 read-only agent tokens")]),
    ("2. Identity & Access Control", "#da1e28",
     ["Team membership, Admin & User roles,", "App ID sign-in, optional Company SSO."],
     [("IAM Access Groups + App ID", "Free: 1,000 sign-ins / mo")]),
    ("3. Team Home Page & AI Assistant", "#0072c3",
     ["Apps, projects, Team Notes, Status", "Pulse, Ask with a per-person allowance."],
     [("Code Engine + watsonx.ai Lite", "Free: 300k tokens / mo")]),
    ("4. Shared State & Configuration", "#009d9a",
     ["Branding, tokens, apps, shortcuts,", "Team Notes, pinned outputs, Team Skills."],
     [("Object Storage (Lite)", "Free: 25 GB / mo")]),
    ("5. Catalog & Project Orchestration", "#0f62fe",
     ["Private Team Catalog, template-driven", "project creation, live output exports."],
     [("Private Catalog + IBM Projects", "$0")]),
]

W, H = 1440, 820


def render_diagram(filename, subtitle, badge_text, boundary_label=None):
    parts = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img" aria-labelledby="t d">',
        f'<title id="t">Team Console · {e(subtitle)}</title>',
        f'<desc id="d">{e(subtitle)} organized into 5 functional blocks on free IBM Cloud plans.</desc>',
        '<defs><style>'
        "text{font-family:'IBM Plex Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif}"
        '.h1{font-size:32px;font-weight:600;fill:#161616}.lead{font-size:18px;fill:#525252}'
        '.t{font-size:20px;font-weight:600;fill:#161616}.b{font-size:16px;fill:#393939}'
        '.svc{font-size:14px;font-weight:600;fill:#525252}.free{font-size:13px;fill:#0e6027}'
        '.pill{font-size:14px;font-weight:600;letter-spacing:.4px}.note{font-size:15px;fill:#525252}'
        '</style></defs>',
        f'<rect width="{W}" height="{H}" fill="#ffffff"/>',
        '<rect x="40" y="36" width="6" height="64" rx="3" fill="#0f62fe"/>',
        f'<text x="64" y="66" class="h1">Team Console · {e(subtitle)}</text>',
        '<text x="64" y="94" class="lead">Shared team context for every AI coding agent, plus a team home page, on IBM Cloud free plans.</text>',
        '<rect x="1150" y="48" width="250" height="38" rx="19" fill="#defbe6" stroke="#42be65"/>',
        f'<text x="1275" y="72" text-anchor="middle" class="pill" fill="#0e6027">{e(badge_text)}</text>',
    ]

    if boundary_label:
        parts += [
            '<rect x="36" y="126" width="1368" height="584" rx="22" fill="#f7f9fc" stroke="#0f62fe" stroke-width="2" stroke-dasharray="8 6"/>',
            f'<text x="64" y="156" class="svc" fill="#0f62fe">{e(boundary_label)}</text>',
        ]

    positions = [
        (60, 178, 420, 235),
        (510, 178, 420, 235),
        (960, 178, 420, 235),
        (285, 445, 420, 235),
        (735, 445, 420, 235),
    ]

    for n, ((title, color, body, svcs), (x, y, cw, ch)) in enumerate(zip(BLOCKS, positions)):
        # The AI agent block comes first and is highlighted.
        box = (f'<rect width="{cw}" height="{ch}" rx="18" fill="#f6f2ff" stroke="{color}" stroke-width="2"/>'
               if n == 0 else
               f'<rect width="{cw}" height="{ch}" rx="18" fill="#ffffff" stroke="#d0d7de"/>')
        parts += [
            f'<g transform="translate({x},{y})">',
            box,
            f'<rect width="{cw}" height="6" rx="3" fill="{color}"/>',
            f'<text x="24" y="46" class="t">{e(title)}</text>',
        ]
        for idx, line in enumerate(body):
            parts.append(f'<text x="24" y="{88 + idx * 24}" class="b">{e(line)}</text>')
        parts.append(f'<line x1="24" y1="146" x2="{cw - 24}" y2="146" stroke="#e8ecef"/>')
        for idx, (svc, free) in enumerate(svcs):
            yy = 176 + idx * 40
            parts.append(f'<text x="24" y="{yy}" class="svc">{e(svc)}</text>')
            parts.append(f'<text x="24" y="{yy + 20}" class="free">{e(free)}</text>')
        parts.append('</g>')

    parts += [
        '<rect x="40" y="730" width="1360" height="56" rx="14" fill="#f4f5f7"/>',
        '<text x="64" y="763" class="note">Zero static API keys: Code Engine uses an IAM Trusted Profile. Reuses existing Lite COS &amp; watsonx.ai instances automatically.</text>',
        '</svg>',
    ]

    out_path = os.path.join(OUT, filename)
    with open(out_path, "w") as f:
        f.write("\n".join(parts) + "\n")
    print("wrote", out_path)


if __name__ == "__main__":
    render_diagram(
        "team-console-quickstart.svg",
        "Quickstart",
        "$0 A MONTH ON FREE PLANS",
    )
    render_diagram(
        "team-console-sso-cbr.svg",
        "Company SSO & Network Guardrails",
        "$0 A MONTH ON FREE PLANS",
        boundary_label="Company SSO (SAML 2.0) + Context-Based Restrictions (CBR) Guardrail Boundary",
    )
