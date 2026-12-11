#!/usr/bin/env python3
"""Generate the simple, functional overview diagrams for each Vibes variation."""
import sys
from xml.sax.saxutils import escape as e

OUT = sys.argv[1] if len(sys.argv) > 1 else __import__("os").path.dirname(__file__) or "."

ICONS = {
    "studio": '<rect x="-12" y="-9" width="24" height="18" rx="2" fill="none" stroke="#fff" stroke-width="2.5"/><line x1="-12" y1="-3" x2="12" y2="-3" stroke="#fff" stroke-width="2.5"/>',
    "site": '<circle r="11" fill="none" stroke="#fff" stroke-width="2.5"/><ellipse rx="5" ry="11" fill="none" stroke="#fff" stroke-width="2"/><line x1="-11" x2="11" stroke="#fff" stroke-width="2"/>',
    "versions": '<ellipse cy="-8" rx="11" ry="4" fill="none" stroke="#fff" stroke-width="2.5"/><path d="M-11 -8 V9 A11 4 0 0 0 11 9 V-8" fill="none" stroke="#fff" stroke-width="2.5"/>',
    "data": '<rect x="-11" y="-10" width="22" height="20" rx="2" fill="none" stroke="#fff" stroke-width="2.5"/><line x1="-11" y1="-3" x2="11" y2="-3" stroke="#fff" stroke-width="2"/><line x1="-11" y1="4" x2="11" y2="4" stroke="#fff" stroke-width="2"/><line x1="-3" y1="-10" x2="-3" y2="10" stroke="#fff" stroke-width="2"/>',
    "lock": '<rect x="-10" y="-3" width="20" height="14" rx="2" fill="#fff"/><path d="M-6 -3 V-7 A6 6 0 0 1 6 -7 V-3" fill="none" stroke="#fff" stroke-width="2.5"/>',
    "ai": '<path d="M0 -13 L3 -3 L13 0 L3 3 L0 13 L-3 3 L-13 0 L-3 -3 Z" fill="#fff"/>',
    "agent": '<path d="M-10 -6 L-3 0 L-10 6" fill="none" stroke="#fff" stroke-width="2.5"/><line x1="0" y1="8" x2="10" y2="8" stroke="#fff" stroke-width="2.5"/>',
    "carbon": '<rect x="-11" y="-11" width="10" height="10" fill="#fff"/><rect x="1" y="-11" width="10" height="10" fill="none" stroke="#fff" stroke-width="2"/><rect x="-11" y="1" width="10" height="10" fill="none" stroke="#fff" stroke-width="2"/><rect x="1" y="1" width="10" height="10" fill="#fff"/>',
}

PERSON = '<circle cy="-7" r="7" fill="#fff"/><path d="M-13 13 a13 10 0 0 1 26 0 z" fill="#fff"/>'

STUDIO = ("A studio to build in", "studio", "#8a3ffc",
          ["Drag in pages or describe them.", "Edit, preview and publish."],
          [("Code Engine", "Free each month: 100,000 vCPU-seconds")])
SITE = ("A site people can visit", "site", "#0f62fe",
        ["Your pages on their own address.", "Share a link, or make it public."],
        [("Code Engine", "Shares the same free allowance")])
VERSIONS = ("Nothing gets lost", "versions", "#009d9a",
            ["The last 15 versions are kept.", "Roll back with one click."],
            [("Object Storage (Lite)", "Free: 25 GB")])
SAFETY = ("Only you get in", "lock", "#da1e28",
          ["Locked to your email, and no", "passwords or keys to leak."],
          [("App ID", "Free each month: 1,000 sign-ins")])
AI = ("An AI helper", "ai", "#ee5396",
      ["Describe a change and see it.", "It stops at the free limit."],
      [("watsonx.ai (Lite)", "Free: 300,000 tokens a month")])
AGENTS = ("Use your coding agent", "agent", "#525252",
          ["Claude, Bob, Cursor and others can", "edit your site for you."],
          [("Built into the studio", "Free")])
CARBON = ("Carbon, built in", "carbon", "#161616",
          ["Pages use Carbon components,", "checked every time you save."],
          [("Carbon Design System", "Free")])
CARBON_AI = ("An AI helper for Carbon", "ai", "#ee5396",
             ["It builds with Carbon, and", "stops at the free limit."],
             [("watsonx.ai (Lite)", "Free: 300,000 tokens a month")])
TOOLS = ("Tools for your team", "site", "#0f62fe",
         ["Forms, trackers and dashboards", "for the colleagues you invite."],
         [("Code Engine", "Shares the same free allowance")])
DATA = ("Tools that remember", "data", "#198038",
        ["Saved answers and records,", "under rules you set."],
        [("Cloudant (Lite)", "Free: 1 GB")])
TEAM_SAFETY = ("Only your team gets in", "lock", "#da1e28",
               ["You sign in to the studio; invited", "colleagues sign in to your tools."],
               [("App ID", "Free each month: 1,000 sign-ins")])

FLAVORS = {
    "quickstart": dict(
        file="enterprise-vibes-quickstart.svg", name="Quickstart",
        lead="Build a website and share it, from your own IBM Cloud account.",
        people=[("You", "#8a3ffc", "build and publish"), ("Visitors", "#0f62fe", "open the pages you share")],
        cards=[STUDIO, SITE, VERSIONS, SAFETY, AI, AGENTS]),
    "carbon": dict(
        file="enterprise-vibes-carbon.svg", name="Carbon",
        lead="Build pages that look and behave like IBM products, with IBM's Carbon design system.",
        people=[("You", "#8a3ffc", "build and publish"), ("Visitors", "#0f62fe", "open the pages you share")],
        cards=[STUDIO, CARBON, SITE, VERSIONS, SAFETY, CARBON_AI]),
    "internal-tools": dict(
        file="enterprise-vibes-internal-tools.svg", name="Internal Tools",
        lead="Build small tools for your team that save data, and invite only the people you choose.",
        people=[("You", "#8a3ffc", "build and invite"), ("Colleagues", "#0f62fe", "use your tools")],
        cards=[STUDIO, TOOLS, DATA, VERSIONS, TEAM_SAFETY, AI]),
}

W, H = 1440, 800
CX = [320, 700, 1080]
CY = [150, 420]
CW, CH = 320, 250


def card(x, y, c):
    title, icon, color, body, services = c
    o = [f'<g transform="translate({x},{y})">',
         f'<rect width="{CW}" height="{CH}" rx="12" fill="#fff" stroke="#d0d0d0"/>',
         f'<rect width="{CW}" height="6" rx="3" fill="{color}"/>',
         f'<g transform="translate(46,58)"><circle r="24" fill="{color}"/>{ICONS[icon]}</g>',
         f'<text x="84" y="66" class="t">{e(title)}</text>']
    for i, line in enumerate(body):
        o.append(f'<text x="24" y="{116 + i * 24}" class="b">{e(line)}</text>')
    o.append(f'<line x1="24" y1="170" x2="{CW - 24}" y2="170" stroke="#e8e8e8"/>')
    for i, (svc, free) in enumerate(services):
        yy = 198 + i * 44
        o.append(f'<text x="24" y="{yy}" class="svc">{e(svc)}</text>')
        o.append(f'<text x="24" y="{yy + 20}" class="free">{e(free)}</text>')
    o.append('</g>')
    return "\n".join(o)


def person(y, who, color, what):
    return (f'<g transform="translate(40,{y})">'
            f'<rect width="230" height="{CH}" rx="12" fill="#f4f4f4"/>'
            f'<g transform="translate(115,80)"><circle r="32" fill="{color}"/>{PERSON}</g>'
            f'<text x="115" y="150" text-anchor="middle" class="t">{e(who)}</text>'
            f'<text x="115" y="178" text-anchor="middle" class="b">{e(what)}</text>'
            f'<path d="M230 {CH // 2} H280" stroke="{color}" stroke-width="2.5"/></g>')


for key, f in FLAVORS.items():
    title = f"Enterprise Vibes Clubhouse {f['name']}: what you get"
    desc = f"{f['lead']} " + " ".join(f"{c[0]}: {' '.join(c[3])}" for c in f["cards"]) + " Everything runs on free plans: $0 a month."
    parts = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img" aria-labelledby="t d">',
        f'<title id="t">{e(title)}</title>',
        f'<desc id="d">{e(desc)}</desc>',
        '<defs><style>'
        "text{font-family:'IBM Plex Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif}"
        '.h1{font-size:32px;font-weight:600;fill:#161616}.lead{font-size:18px;fill:#525252}'
        '.t{font-size:21px;font-weight:600;fill:#161616}.b{font-size:17px;fill:#393939}'
        '.svc{font-size:15px;font-weight:600;fill:#525252}.free{font-size:14px;fill:#0e6027}'
        '.pill{font-size:14px;font-weight:600;letter-spacing:.4px}.note{font-size:15px;fill:#525252}'
        '</style></defs>',
        f'<rect width="{W}" height="{H}" fill="#fff"/>',
        '<rect x="40" y="38" width="6" height="64" rx="3" fill="#8a3ffc"/>',
        f'<text x="64" y="68" class="h1">Enterprise Vibes Clubhouse · {e(f["name"])}</text>',
        f'<text x="64" y="96" class="lead">{e(f["lead"])}</text>',
        '<rect x="1170" y="50" width="230" height="38" rx="19" fill="#defbe6" stroke="#42be65"/>',
        '<text x="1285" y="75" text-anchor="middle" class="pill" fill="#0e6027">$0 A MONTH ON FREE PLANS</text>',
    ]
    for i, (who, color, what) in enumerate(f["people"]):
        parts.append(person(CY[i], who, color, what))
    for i, c in enumerate(f["cards"]):
        parts.append(card(CX[i % 3], CY[i // 3], c))
    parts += [
        '<rect x="40" y="700" width="1360" height="60" rx="12" fill="#f4f4f4"/>',
        '<text x="64" y="736" class="note">Deploys in one click from IBM Cloud Projects. Needs a Pay-As-You-Go account; stays at $0 unless you go past a free allowance.</text>',
        '</svg>',
    ]
    open(f"{OUT}/{f['file']}", "w").write("\n".join(parts) + "\n")
    print("wrote", f["file"])
