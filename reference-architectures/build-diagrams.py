#!/usr/bin/env python3
"""Generate every catalog diagram for Enterprise Vibes Clubhouse and Workplane.

    python3 reference-architectures/build-diagrams.py [out_dir]

One shared style: system fonts, Carbon colours, white boxes with a coloured
top bar, the service name as a grey secondary label, numbered steps on arrows
and a short legend. Self-contained SVG: no external fonts or images.
"""
import os
import sys
from xml.sax.saxutils import escape as e

OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.dirname(os.path.abspath(__file__))

INK, BODY, MUTED, LINE = "#161616", "#393939", "#525252", "#8d8d8d"
BLUE, PURPLE, TEAL, GREEN, RED, MAGENTA, GRAY, CYAN = (
    "#0f62fe", "#8a3ffc", "#007d79", "#198038", "#da1e28", "#d02670", "#6f6f6f", "#0072c3")
FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"

STYLE = (
    f"text{{font-family:{FONT}}}"
    f".h1{{font-size:30px;font-weight:700;fill:{INK}}}"
    f".lead{{font-size:19px;fill:{MUTED}}}"
    f".t{{font-size:20px;font-weight:700;fill:{INK}}}"
    f".b{{font-size:17px;fill:{BODY}}}"
    f".s{{font-size:16px;fill:{MUTED}}}"
    f".who{{font-size:19px;font-weight:700;fill:{INK}}}"
    f".zone{{font-size:18px;font-weight:700;fill:{BLUE}}}"
    f".lab{{font-size:16px;font-weight:700;fill:{INK};paint-order:stroke;stroke:#fff;stroke-width:6px;stroke-linejoin:round}}"
    f".labd{{font-size:16px;font-weight:600;fill:{MUTED};paint-order:stroke;stroke:#fff;stroke-width:6px;stroke-linejoin:round}}"
    ".num{font-size:15px;font-weight:700;fill:#fff}"
    f".leg{{font-size:16px;fill:{BODY}}}"
    f".tag{{font-size:14px;font-weight:700;fill:{MUTED};letter-spacing:.5px}}"
    ".pill{font-size:16px;font-weight:700;fill:#0e6027}"
)

PERSON = ('<circle cy="-6" r="6.5" fill="#fff"/><path d="M-12 12 a12 9 0 0 1 24 0 z" fill="#fff"/>')
TEAM = ('<circle cx="-6" cy="-6" r="5" fill="#fff"/><circle cx="7" cy="-6" r="5" fill="#fff"/>'
        '<path d="M-15 11 a9 8 0 0 1 18 0 z" fill="#fff"/><path d="M-2 11 a9 8 0 0 1 18 0 z" fill="#fff"/>')
AGENT = ('<path d="M-10 -7 L-3 0 L-10 7" fill="none" stroke="#fff" stroke-width="3"/>'
         '<line x1="1" y1="8" x2="11" y2="8" stroke="#fff" stroke-width="3"/>')
REPO = ('<circle cx="-6" cy="-8" r="3.5" fill="none" stroke="#fff" stroke-width="2.5"/>'
        '<circle cx="-6" cy="9" r="3.5" fill="none" stroke="#fff" stroke-width="2.5"/>'
        '<circle cx="7" cy="-2" r="3.5" fill="none" stroke="#fff" stroke-width="2.5"/>'
        '<path d="M-6 -4.5 V5.5 M7 1.5 C7 5 -6 3 -6 5.5" fill="none" stroke="#fff" stroke-width="2.5"/>')
CLOUD = ('<path d="M-11 7 a6 6 0 0 1 0 -12 a8 8 0 0 1 15 -2 a6 6 0 0 1 7 7 a4 4 0 0 1 -2 7 z" fill="#fff"/>')
ICONS = {"person": PERSON, "team": TEAM, "agent": AGENT, "repo": REPO, "cloud": CLOUD}


class D:
    def __init__(self, w, h, title, lead, desc):
        self.w, self.h, self.title, self.lead, self.desc = w, h, title, lead, desc
        self.p = []

    def header(self, badge="$0 on free plans", color=BLUE):
        self.p += [
            f'<rect x="40" y="34" width="6" height="66" rx="3" fill="{color}"/>',
            f'<text x="64" y="64" class="h1">{e(self.title)}</text>',
            f'<text x="64" y="94" class="lead">{e(self.lead)}</text>']
        if badge:
            bw = 26 + len(badge) * 9
            x = self.w - 40 - bw
            self.p += [f'<rect x="{x}" y="44" width="{bw}" height="40" rx="20" fill="#defbe6" stroke="#24a148" stroke-width="2"/>',
                       f'<text x="{x + bw / 2}" y="70" text-anchor="middle" class="pill">{e(badge)}</text>']

    def zone(self, x, y, w, h, label, color=BLUE, fill="#f2f6ff", dash="10 6"):
        self.p += [f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="16" fill="{fill}" stroke="{color}" stroke-width="2" stroke-dasharray="{dash}"/>',
                   f'<text x="{x + 22}" y="{y + 32}" class="zone" style="fill:{color}">{e(label)}</text>']

    def actor(self, x, y, w, h, who, lines, icon="person", color=PURPLE, optional=False):
        dash = ' stroke-dasharray="6 5"' if optional else ""
        self.p += [f'<g transform="translate({x},{y})">',
                   f'<rect width="{w}" height="{h}" rx="12" fill="#f4f4f4" stroke="#c6c6c6" stroke-width="1.5"{dash}/>',
                   f'<g transform="translate(36,{h / 2 if not lines else 38})"><circle r="21" fill="{color}"/>{ICONS[icon]}</g>',
                   f'<text x="68" y="{h / 2 + 7 if not lines else 45}" class="who">{e(who)}</text>']
        for i, ln in enumerate(lines):
            self.p.append(f'<text x="20" y="{84 + i * 23}" class="s">{e(ln)}</text>')
        self.p.append('</g>')

    def box(self, x, y, w, h, title, lines=(), service=(), color=BLUE, optional=False, tag=None):
        dash = ' stroke-dasharray="7 5"' if optional else ""
        self.p += [f'<g transform="translate({x},{y})">',
                   f'<rect width="{w}" height="{h}" rx="12" fill="#fff" stroke="{LINE}" stroke-width="1.5"{dash}/>',
                   f'<path d="M0 12 a12 12 0 0 1 12 -12 h{w - 24} a12 12 0 0 1 12 12 v-5 h-{w} z" fill="{color}"/>',
                   f'<text x="20" y="38" class="t">{e(title)}</text>']
        if tag:
            self.p.append(f'<text x="{w - 18}" y="36" text-anchor="end" class="tag">{e(tag)}</text>')
        yy = 66
        for ln in lines:
            self.p.append(f'<text x="20" y="{yy}" class="b">{e(ln)}</text>')
            yy += 23
        if service:
            sy = h - 16 - (len(service) - 1) * 21
            self.p.append(f'<line x1="20" y1="{sy - 25}" x2="{w - 20}" y2="{sy - 25}" stroke="#e0e0e0"/>')
            for i, s in enumerate(service):
                self.p.append(f'<text x="20" y="{sy + i * 21}" class="s">{e(s)}</text>')
        self.p.append('</g>')

    def arrow(self, pts, dashed=False, both=False, color=None):
        c = color or (GRAY if dashed else INK)
        d = "M" + " L".join(f"{x} {y}" for x, y in pts)
        da = ' stroke-dasharray="7 6"' if dashed else ""
        mk = "ad" if dashed else "a"
        start = f' marker-start="url(#{mk}s)"' if both else ""
        self.p.append(f'<path d="{d}" fill="none" stroke="{c}" stroke-width="{2 if dashed else 2.5}"{da} marker-end="url(#{mk})"{start}/>')

    def label(self, x, y, text, num=None, dashed=False, anchor="start"):
        if num is not None:
            self.p += [f'<circle cx="{x}" cy="{y - 5}" r="14" fill="{BLUE}" stroke="#fff" stroke-width="3"/>',
                       f'<text x="{x}" y="{y}" text-anchor="middle" class="num">{num}</text>']
            x += 20
        if text:
            self.p.append(f'<text x="{x}" y="{y}" text-anchor="{anchor}" class="{"labd" if dashed else "lab"}">{e(text)}</text>')

    def legend(self, y, steps, lines=True, note=None):
        rows = (len(steps) + 1) // 2
        h = rows * 30 + (64 if note else 34)
        if lines:
            h = max(h, 94 if note else 64)
        self.h = max(self.h, y + h + 24)
        self.p.append(f'<rect x="40" y="{y}" width="{self.w - 80}" height="{h}" rx="12" fill="#f4f4f4"/>')
        for i, s in enumerate(steps):
            col, row = i % 2, i // 2
            x, yy = 70 + col * 520, y + 34 + row * 30
            self.p += [f'<circle cx="{x}" cy="{yy - 5}" r="12" fill="{BLUE}"/>',
                       f'<text x="{x}" y="{yy}" text-anchor="middle" class="num" style="font-size:13px">{i + 1}</text>',
                       f'<text x="{x + 22}" y="{yy}" class="leg">{e(s)}</text>']
        if lines:
            yy = y + 34
            x = self.w - 290
            self.p += [f'<line x1="{x}" y1="{yy - 5}" x2="{x + 44}" y2="{yy - 5}" stroke="{INK}" stroke-width="2.5" marker-end="url(#a)"/>',
                       f'<text x="{x + 56}" y="{yy}" class="leg">people and agents</text>',
                       f'<line x1="{x}" y1="{yy + 25}" x2="{x + 44}" y2="{yy + 25}" stroke="{GRAY}" stroke-width="2" stroke-dasharray="7 6" marker-end="url(#ad)"/>',
                       f'<text x="{x + 56}" y="{yy + 30}" class="leg">behind the scenes</text>']
        if note:
            ny = y + 34 + max(rows, 2 if lines else rows) * 30 + 4
            self.p.append(f'<text x="70" y="{ny}" class="s">{e(note)}</text>')

    def inner(self, x, y, w, h, title, lines=(), dashed=False, color=BLUE):
        dash = ' stroke-dasharray="6 5"' if dashed else ""
        self.p += [f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="8" fill="#f2f6ff" stroke="{color}" stroke-width="1.5"{dash}/>',
                   f'<text x="{x + 16}" y="{y + 30}" class="t" style="font-size:18px">{e(title)}</text>']
        for i, ln in enumerate(lines):
            self.p.append(f'<text x="{x + 16}" y="{y + 56 + i * 22}" class="b" style="font-size:16px">{e(ln)}</text>')

    def write(self, name):
        head = [
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {self.w} {self.h}" width="{self.w}" height="{self.h}" role="img" aria-labelledby="t d">',
            f'<title id="t">{e(self.title)}</title>',
            f'<desc id="d">{e(self.desc)}</desc>',
            f'<defs><style>{STYLE}</style>',
            f'<marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 L10 5 L0 10 z" fill="{INK}"/></marker>',
            f'<marker id="as" viewBox="0 0 10 10" refX="1" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M10 0 L0 5 L10 10 z" fill="{INK}"/></marker>',
            f'<marker id="ad" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 L10 5 L0 10 z" fill="{GRAY}"/></marker>',
            f'<marker id="ads" viewBox="0 0 10 10" refX="1" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M10 0 L0 5 L10 10 z" fill="{GRAY}"/></marker>',
            '</defs>',
            f'<rect width="{self.w}" height="{self.h}" fill="#fff"/>']
        path = os.path.join(OUT, name)
        with open(path, "w") as f:
            f.write("\n".join(head + self.p + ["</svg>"]) + "\n")
        print("wrote", path, os.path.getsize(path), "bytes")


# ---------------------------------------------------------------- Vibes
def vibes_quickstart():
    d = D(1440, 900, "Enterprise Vibes Clubhouse · Quickstart",
          "Build a website, save it, and share it, from your own IBM Cloud account.",
          "What happens in the Quickstart. 1: You sign in with your passkey; only you can. 2: You build in your studio, "
          "ask the AI helper, or paste one Agent Connect prompt into your own AI agent. 3: Every change stores "
          "your site and a version in your files. 4: Visitors open your website on its own address. "
          "The studio and website are Code Engine apps, the studio checks your passkey itself, files are in Cloud Object Storage "
          "(Lite) and the AI helper is watsonx.ai Lite. Everything runs in your IBM Cloud account, $0 on free plans.")
    d.header()
    d.actor(40, 190, 240, 130, "You", ["build and publish", "in your browser"], "person", PURPLE)
    d.actor(40, 390, 240, 130, "Your AI agent", ["Bob, Claude Code, Cursor", "and other MCP agents"], "agent", GRAY)
    d.actor(40, 620, 240, 110, "Visitors", ["anyone with your link"], "team", BLUE)
    d.zone(330, 130, 1070, 640, "Your IBM Cloud account")
    d.box(560, 180, 360, 130, "Sign-in (only you)", ["With your face, finger or PIN"], ["Passkey · built into the studio"], RED)
    d.box(560, 360, 360, 170, "Your studio", ["Where you build: AI, preview,", "screenshot, share"], ["Code Engine app"], PURPLE)
    d.box(560, 600, 360, 140, "Your website", ["What visitors see, on its", "own address"], ["Code Engine app"], BLUE)
    d.box(1090, 190, 280, 170, "AI helper", ["Describe a change,", "review it, keep it"], ["watsonx.ai Lite", "300,000 tokens a month"], MAGENTA)
    d.box(1090, 430, 280, 170, "Your files", ["Your site and the", "last 15 versions"], ["Cloud Object Storage", "(Lite)"], TEAL)
    d.arrow([(280, 235), (560, 240)]);                    d.label(345, 226, "You sign in", 1)
    d.arrow([(280, 290), (560, 420)]);                    d.label(345, 330, "Build or ask the AI", 2)
    d.arrow([(280, 455), (560, 470)]);                    d.label(345, 450, "Or your agent builds", 2)
    d.arrow([(920, 400), (1090, 290)], dashed=True);      d.label(990, 335, "", 2)
    d.arrow([(920, 480), (1090, 500)]);                   d.label(935, 530, "Every change", 3)
    d.arrow([(280, 675), (560, 670)]);                    d.label(345, 660, "Visitors open your site", 4)
    d.arrow([(1090, 560), (920, 650)], dashed=True);      d.label(1010, 650, "reads", dashed=True)
    d.legend(790, ["You sign in with your passkey (only you can)",
                   "Build in the studio, ask the AI, or use your agent",
                   "Every change stores the site and a version",
                   "Visitors open your site through your link"],
             note="No cloud keys are stored. Export now and then: IBM can delete free services after 30 days without use.")
    d.write("enterprise-vibes-quickstart.svg")


def vibes_flavor(carbon_only):
    if carbon_only:
        name, file, lead = "Carbon", "enterprise-vibes-carbon.svg", "Pages built from IBM Carbon components, checked on every save."
    else:
        name, file, lead = "Internal Tools", "enterprise-vibes-internal-tools.svg", "Carbon tools that invited colleagues sign in to use, with saved data."
    title = f"Enterprise Vibes Clubhouse · {name}"
    desc_tail = (" Invited colleagues sign in on the site (never the studio); pages save data through Vibes Data at /_data/ "
                 "into one Cloudant Lite database, under a rule per collection." if not carbon_only else
                 " Visitors open share links on the site's own origin.")
    d = D(1440, 960, title, lead,
          f"{title}. The owner signs in to the studio app with a passkey; coding agents use the studio's MCP endpoint "
          "with an expiring key from Agent Connect; a connected repo can deploy on every push. The studio checks Carbon "
          "on every save, writes the bucket (live, versions, meta) and calls watsonx.ai Lite; the site app reads the "
          "bucket on its own origin." + desc_tail + " Each app uses its own IAM trusted profile: no stored cloud keys.")
    d.header()
    d.actor(40, 180, 250, 120, "You (owner)", ["studio sign-in"], "person", PURPLE)
    d.actor(40, 330, 250, 130, "Your AI agent", ["MCP · ev_agent_ key", "from Agent Connect"], "agent", GRAY)
    d.actor(40, 490, 250, 130, "Your repo", ["optional · ev_deploy_", "key or GitHub webhook"], "repo", GRAY, optional=True)
    d.actor(40, 680, 250, 110, "Visitors" if carbon_only else "Colleagues",
            ["share link or public" if carbon_only else "invited with a link"], "team", BLUE)
    d.zone(330, 130, 1070, 700, "Your IBM Cloud account")
    d.box(560, 175, 380, 140 if carbon_only else 160, "Sign-in",
          ["Owner only, with a passkey"] if carbon_only else ["Passkeys: you, plus colleagues", "you invite (on the site)"],
          ["Built into the studio"], RED)
    d.box(560, 360, 380, 210, "Studio app", ["AI builder, preview, history, sharing", "Carbon templates and AI guidance",
                                           "Carbon check on every save", "MCP at /api/mcp"], ["Code Engine · trusted profile"], PURPLE)
    if carbon_only:
        d.box(560, 630, 380, 170, "Site app", ["Own origin, no studio cookie", "Carbon assets at /_carbon/"], ["Code Engine · trusted profile"], BLUE)
    else:
        d.box(560, 610, 380, 190, "Site app", ["Own origin, read-only bucket", "Colleague sign-in cookie",
                                             "Vibes Data API at /_data/"], ["Code Engine · trusted profile"], BLUE)
    d.box(1080, 175, 290, 170, "AI helper", ["Granite, owner only"], ["watsonx.ai Lite", "300,000 tokens a month"], MAGENTA)
    d.box(1080, 400, 290, 180, "Files and versions", ["live/ · versions/ · _meta/", "last 15 + up to 10 pinned"],
          ["Object Storage (Lite)", "CBR rule: enforced"], TEAL)
    if not carbon_only:
        d.box(1080, 630, 290, 170, "Saved data", ["One database, a rule", "per collection"], ["Cloudant (Lite)", "1 GB free"], GREEN)
    d.arrow([(290, 235), (560, 240)]);                 d.label(345, 226, "Sign in", 1)
    d.arrow([(290, 265), (560, 420)]);                 d.label(400, 318, "Build", 2)
    d.arrow([(290, 395), (560, 470)]);                 d.label(345, 400, "MCP tools", 2)
    d.arrow([(290, 555), (560, 530)], dashed=True);    d.label(345, 535, "Deploy on push", dashed=True)
    d.arrow([(940, 410), (1080, 290)], dashed=True);   d.label(1000, 345, "", 2)
    d.arrow([(940, 470), (1080, 480)]);                d.label(965, 455, "Save", 3)
    d.arrow([(1080, 545), (940, 670)], dashed=True);   d.label(1010, 640, "read", dashed=True)
    if carbon_only:
        d.arrow([(290, 735), (560, 725)]);             d.label(345, 718, "Open shared pages", 4)
    else:
        d.arrow([(290, 735), (560, 715)]);             d.label(345, 714, "Sign in and use", 4)
        d.arrow([(940, 745), (1080, 730)], dashed=True); d.label(968, 775, "/_data", dashed=True)
    steps = ["You sign in to the studio with your passkey",
             "Build with the AI, your agent or an upload",
             "Save checks Carbon, then stores a version",
             "Visitors open share links on the site" if carbon_only else
             "Colleagues sign in to the site, save data"]
    d.legend(850, steps, note="Each app swaps its Code Engine token for its own IAM trusted profile, so no cloud keys are stored. $0 on free plans.")
    d.write(file)


def vibes_architecture():
    d = D(1440, 1080, "Enterprise Vibes Clubhouse · Reference architecture",
          "Two apps from one image, one bucket, owner-only sign-in, deployed and managed with IBM Cloud Projects.",
          "Reference architecture. 1: The owner deploys from IBM Cloud Projects. 2: Schematics provisions the studio and "
          "site Code Engine apps (one image from GitHub Container Registry), the Object Storage bucket, two IAM "
          "trusted profiles and a CBR rule. 3: The owner opens the studio through the one-time launch link and "
          "creates a passkey (App ID is optional, for company SSO). 4: Visitors open share links on the site's own origin. 5: Each app swaps its "
          "Code Engine token for its trusted profile. 6: The studio writes the bucket, the site reads it. 7: The studio "
          "calls watsonx.ai Lite. 8: Coding agents use MCP at /api/mcp with an expiring Agent Connect key. 9: A repo deploys "
          "on push with a deploy key or GitHub webhook. Internal Tools adds invited colleague sign-in on the site and "
          "Cloudant for Vibes Data.")
    d.header()
    d.actor(40, 170, 250, 120, "You (owner)", ["deploy, then build"], "person", PURPLE)
    d.actor(40, 330, 250, 120, "Your AI agent", ["MCP · ev_agent_ key"], "agent", GRAY)
    d.actor(40, 490, 250, 130, "Your repo / CI", ["ev_deploy_ key or", "GitHub webhook"], "repo", GRAY, optional=True)
    d.actor(40, 660, 250, 130, "Visitors", ["share links; invited", "colleagues (Internal Tools)"], "team", BLUE)
    d.actor(40, 830, 250, 110, "Release image", ["ghcr.io · enterprise-vibes"], "cloud", GRAY)
    d.zone(330, 130, 1070, 840, "Your IBM Cloud account")
    d.box(400, 175, 970, 90, "IBM Cloud Projects", ["Validate, $0 estimate, deploy, settings and drift for everything below"],
          (), BLUE, tag="SCHEMATICS (TERRAFORM)")
    d.box(400, 320, 330, 260, "Studio app", ["/studio and /api/*", "MCP at /api/mcp", "Agent Connect, upload,", "share, export, history",
                                          "Carbon checks, AI builder"], ["Code Engine · scale to zero"], PURPLE)
    d.box(400, 640, 330, 200, "Site app", ["Hosted pages, own origin,", "no studio cookie", "/_data/ (Internal Tools)"],
          ["Code Engine · scale to zero"], BLUE)
    d.box(790, 320, 270, 170, "AI", ["Granite, owner only,", "budget guard"], ["watsonx.ai Lite", "300k tokens/month"], MAGENTA)
    d.box(790, 530, 270, 170, "Bucket", ["live/ · versions/ ·", "_meta/"], ["Object Storage (Lite)", "25 GB"], TEAL)
    d.box(790, 740, 270, 180, "Saved data", ["Vibes Data for", "Internal Tools"], ["Cloudant (Lite)", "optional"], GREEN, optional=True)
    d.box(1110, 320, 260, 190, "Sign-in", ["Passkeys: owner and", "invited colleagues;", "launch link once"], ["App ID only for SSO"], RED)
    d.box(1110, 550, 260, 170, "Identity, guardrails", ["2 trusted profiles,", "CBR (enforced)"], ["IAM · no stored keys"], RED)
    d.arrow([(290, 215), (400, 215)]);                     d.label(345, 210, "", 1)
    d.arrow([(565, 265), (565, 320)], dashed=True);        d.label(585, 300, "", 2)
    d.arrow([(290, 265), (400, 360)]);                     d.label(345, 300, "", 3)
    d.arrow([(290, 390), (400, 420)]);                     d.label(345, 393, "", 8)
    d.arrow([(290, 555), (400, 520)], dashed=True);        d.label(345, 552, "", 9)
    d.arrow([(290, 725), (400, 725)]);                     d.label(345, 720, "", 4)
    d.arrow([(730, 400), (790, 400)], dashed=True);        d.label(760, 385, "", 7)
    d.arrow([(730, 520), (790, 590)]);                     d.label(752, 540, "", 6)
    d.arrow([(790, 650), (730, 690)], dashed=True)
    d.arrow([(730, 800), (790, 820)], dashed=True)
    d.label(1240, 548, "", 5)
    d.label(1240, 318, "", 3)
    d.arrow([(290, 885), (565, 885), (565, 840)], dashed=True); d.label(310, 910, "image pulled by both apps", dashed=True)
    d.legend(990, ["Deploy from IBM Cloud Projects (prefilled inputs)",
                   "Schematics provisions apps, bucket, access",
                   "You open the studio: launch link, then passkey",
                   "Visitors open share links on the site origin",
                   "Each app gets a trusted profile: no stored keys",
                   "The studio writes the bucket; the site reads it",
                   "The studio calls watsonx.ai (Lite allowance)",
                   "Agents use MCP with an Agent Connect key",
                   "A repo deploys on push with a deploy key"])
    d.write("enterprise-vibes-architecture.svg")


# ---------------------------------------------------------------- Workplane
def workplane_quickstart():
    d = D(1440, 900, "Workplane · Quickstart",
          "One home page for your team's IBM Cloud work, shared with every teammate's AI agent.",
          "What happens in the Workplane Quickstart. 1: Your team opens Workplane and signs in with passkeys. 2: Everyone sees the team's "
          "apps and shortcuts, projects and outputs, and Team Notes and Skills. 3: Anyone can ask the AI assistant. 4: Your "
          "coding agent connects through Connect AI: one prompt gives it the Agent Kit, Team Skills and a read-only MCP server. "
          "Optionally, a GitHub repo holds the settings as code: everyday edits sync in the background and governed changes "
          "become pull requests. Workplane is a Code Engine app with built-in passkey sign-in and roles in IAM access groups; notes and "
          "skills are kept in Cloud Object Storage (Lite), projects in IBM Cloud Projects and the Team Catalog, and the "
          "assistant uses watsonx.ai Lite. $0 on free plans.")
    d.header()
    d.actor(40, 190, 250, 130, "Your team", ["Users and Admins", "in their browser"], "team", PURPLE)
    d.actor(40, 400, 250, 140, "Your coding agent", ["Bob, Claude, Cursor", "and others"], "agent", GRAY)
    d.actor(40, 600, 250, 140, "GitHub repo", ["optional: settings", "as code"], "repo", GRAY, optional=True)
    d.zone(330, 130, 1070, 640, "Your IBM Cloud account")
    d.box(560, 170, 380, 575, "Workplane", ["Your team's home page.", "Only your team signs in;", "roles are Users and Admins.", "", "Status Pulse shows what", "needs attention now."],
          ["Code Engine app · passkeys", "IAM access groups"], BLUE)
    d.inner(580, 400, 340, 130, "Connect AI", ["One prompt: Agent Kit, Team", "Skills, read-only MCP server"])
    d.inner(580, 560, 340, 100, "Repo sync (optional)", ["Edits sync; big changes are PRs"], dashed=True)
    d.box(1080, 170, 290, 125, "Apps & shortcuts", ["Open IBM Cloud tools"], ["Links to cloud.ibm.com"], CYAN)
    d.box(1080, 320, 290, 125, "Projects & outputs", ["From the Team Catalog"], ["IBM Cloud Projects"], BLUE)
    d.box(1080, 470, 290, 125, "Team Notes & Skills", ["Shared by everyone"], ["Object Storage (Lite)"], TEAL)
    d.box(1080, 620, 290, 125, "AI assistant", ["Short answers"], ["watsonx.ai Lite"], MAGENTA)
    d.arrow([(290, 255), (560, 255)]);                   d.label(345, 245, "Opens Workplane", 1)
    for y in (232, 382, 532):
        d.arrow([(940, y), (1080, y)])
        d.label(985, y - 12, "", 2)
    d.arrow([(940, 682), (1080, 682)]);                  d.label(985, 670, "Ask", 3)
    d.arrow([(290, 470), (580, 470)]);                   d.label(345, 460, "Reads (read-only)", 4)
    d.arrow([(290, 670), (580, 620)], dashed=True, both=True); d.label(345, 625, "Sync and PRs", dashed=True)
    d.legend(790, ["Your team signs in to Workplane with passkeys",
                   "See apps, projects, notes and skills",
                   "Ask the AI assistant about your setup",
                   "Your coding agent connects with one prompt"],
             note="No cloud keys are stored: the app reaches only its own groups, bucket, projects and Team Catalog.")
    d.write("team-console-quickstart.svg")


def workplane_sso_cbr():
    d = D(1440, 1000, "Workplane · Company SSO & Network Guardrails",
          "Quickstart plus company sign-in (SAML 2.0) and enforced network rules on storage.",
          "Workplane with company SSO and network guardrails. Teammates sign in through App ID with your company identity "
          "provider (SAML 2.0); roles are IAM access groups (Users, Admins). Coding agents use the read-only MCP server at "
          "/mcp with tc_mcp_ tokens, plus the Agent Kit and Team Skills from Connect AI. An optional GitHub repo holds the "
          "workplane/ settings folder: an HMAC-checked webhook imports pushes, everyday edits commit in the background and "
          "governed changes open pull requests. The config bucket sits behind enforced context-based restrictions: only "
          "the Code Engine project, Schematics and optional admin IPs can reach it. Projects, the Team Catalog (private "
          "catalog) and watsonx.ai Lite complete it. Free plans, except App ID from January 1, 2027.")
    d.header("Free plans, plus App ID")
    d.actor(40, 180, 250, 120, "Your team", ["company sign-in"], "team", PURPLE)
    d.actor(40, 330, 250, 120, "Company IdP", ["Okta, Entra ID, ADFS"], "cloud", RED)
    d.actor(40, 500, 250, 140, "Your coding agent", ["MCP · tc_mcp_ token", "read-only"], "agent", GRAY)
    d.actor(40, 700, 250, 140, "GitHub repo", ["optional · workplane/", "/hooks/github"], "repo", GRAY, optional=True)
    d.zone(330, 130, 1070, 750, "Your IBM Cloud account")
    d.box(370, 180, 320, 150, "Sign-in", ["SAML 2.0 company SSO"], ["App ID"], RED)
    d.box(370, 380, 320, 130, "Roles", ["Users and Admins"], ["IAM access groups"], RED)
    d.box(370, 640, 320, 170, "Projects & Team Catalog", ["Approved architectures,", "new projects in clicks"],
          ["IBM Cloud Projects · catalog"], BLUE)
    d.box(740, 180, 340, 640, "Workplane app", ["Home: apps, projects,", "notes, Status Pulse", "", "Ask, the AI assistant", "", "Team Catalog picker", "with live search"],
          ["Code Engine · trusted profile", "no stored cloud keys"], BLUE)
    d.inner(760, 520, 300, 120, "Connect AI", ["Agent Kit, Team Skills,", "MCP at /mcp (read-only)"])
    d.inner(760, 660, 300, 85, "Repo sync", ["Edits commit; governed = PRs"], dashed=True)
    d.box(1130, 180, 240, 150, "AI assistant", ["Allowance each"], ["watsonx.ai Lite"], MAGENTA)
    d.zone(1110, 380, 280, 340, "CBR: enforced", RED, "#fff1f1", "6 5")
    d.box(1130, 430, 240, 270, "Config bucket", ["Settings, notes,", "skills. Reachable", "only from Code", "Engine, Schematics,", "admin IPs"],
          ["Object Storage (Lite)"], TEAL)
    d.arrow([(290, 240), (370, 245)]);                   d.label(320, 228, "", 1)
    d.arrow([(290, 390), (370, 300)], dashed=True, both=True)
    d.arrow([(690, 255), (740, 255)]);                   d.label(715, 240, "", 1)
    d.arrow([(690, 445), (740, 445)], dashed=True)
    d.arrow([(1080, 255), (1130, 255)]);                 d.label(1105, 240, "", 3)
    d.arrow([(1080, 600), (1130, 600)], dashed=True)
    d.arrow([(740, 725), (690, 725)]);                   d.label(715, 712, "", 2)
    d.arrow([(290, 570), (760, 570)]);                   d.label(400, 560, "Read-only MCP", 4)
    d.arrow([(290, 770), (330, 770), (330, 850), (1040, 850), (1040, 745)], dashed=True, both=True)
    d.label(400, 842, "Webhook, commits, PRs", dashed=True)
    d.legend(900, ["Sign in with company SSO; roles from IAM",
                   "See and start projects from the Team Catalog",
                   "Ask the AI assistant",
                   "Agents connect through Connect AI"],
             note="Only the Code Engine project, Schematics and optional admin IPs can reach the bucket. Free plans, except App ID from January 1, 2027.")
    d.write("team-console-sso-cbr.svg")


# ---------------------------------------------------------------- Workplane: access from spin up to spin down
# One column, 400 wide, so the text stays readable at phone width. Colours come in light and dark pairs and follow the
# reader's setting; every identity is also named in text, so colour never carries the meaning alone.
WHO = {  # name, Carbon 60 (light), Carbon 40 (dark)
    "person": ("A person", "#8a3ffc", "#be95ff"),
    "workplane": ("Workplane's profile", "#0f62fe", "#78a9ff"),
    "deploy": ("Deploy profile", "#007d79", "#08bdba"),
    "key": ("Service ID with a temporary key", "#198038", "#42be65"),
    "app": ("The deployed app", "#6f6f6f", "#a8a8a8"),
}


def access_lifecycle():
    phases = [
        ("Spin up", [
            ("person", "Signs in and picks a template|the Admins approved", ""),
            ("workplane", "Checks the team's rules and|creates the project", "Whole account, create only"),
            ("workplane", "Adds that one project to the|deploy profile's trust", ""),
            ("workplane", "Adds the template, then asks to|validate, approve and deploy", ""),
            ("deploy", "IBM Cloud Projects uses it to get|a service ID and a new key", ""),
            ("key", "Creates the resources in the|allowed resource group", "Can manage identities, whole account"),
        ]),
        ("Running", [
            ("app", "Runs with the identity its|template gives it, if any", ""),
        ]),
        ("Spin down", [
            ("workplane", "Its timer asks for the undeploy,|or an Admin does in IBM Cloud", ""),
            ("key", "Gets another new key and|removes the resources", ""),
            ("workplane", "After a self-destruct, takes the|project off the trust", ""),
        ]),
    ]
    ends = {"Spin up": "The key ends with the operation.", "Running": "The deploy profile still trusts the project.",
            "Spin down": "The project record stays."}
    title = "Who acts when, from spin up to spin down"
    desc = []
    n, y, p = 0, 88, []
    for phase, steps in phases:
        top = y
        y += 48
        body = []
        for i, (who, what, wide) in enumerate(steps):
            n += 1
            lines = what.split("|")
            h = 80 + (32 if wide else 0)
            if i:
                body.append(f'<path d="M40 {y - 16} V{y - 3}" class="ln" marker-end="url(#a)"/>')
            body += [f'<rect x="24" y="{y}" width="352" height="{h}" class="card"/>',
                     f'<rect x="24" y="{y}" width="4" height="{h}" class="f-{who}"/>',
                     f'<circle cx="52" cy="{y + 24}" r="12" class="f-{who}"/>',
                     f'<text x="52" y="{y + 29}" text-anchor="middle" class="num">{n}</text>',
                     f'<text x="74" y="{y + 29}" class="who t-{who}">{e(WHO[who][0])}</text>']
            body += [f'<text x="74" y="{y + 50 + j * 19}" class="b">{e(ln)}</text>' for j, ln in enumerate(lines)]
            if wide:
                body += [f'<rect x="74" y="{y + 78}" width="{20 + len(wide) * 7.1:.0f}" height="24" rx="12" class="wide"/>',
                         f'<text x="84" y="{y + 94}" class="w">{e(wide)}</text>']
            desc.append(f"{n}: {WHO[who][0]}. {' '.join(lines)}.{' ' + wide + '.' if wide else ''}")
            y += h + 16
        body.append(f'<text x="24" y="{y + 10}" class="end">{e(ends[phase])}</text>')
        desc.append(ends[phase])
        y += 24
        p += [f'<rect x="8" y="{top}" width="384" height="{y - top}" class="zone"/>',
              f'<text x="24" y="{top + 30}" class="ph">{phase}</text>'] + body
        y += 16
    light = "".join(f".f-{k}{{fill:{c}}}.t-{k}{{fill:{c}}}" for k, (_, c, _d) in WHO.items())
    dark = "".join(f".f-{k}{{fill:{c}}}.t-{k}{{fill:{c}}}" for k, (_, _l, c) in WHO.items())
    style = (
        f"text{{font-family:{FONT}}}.bg{{fill:#fff}}.h{{font-size:18px;font-weight:700}}.h,.ph,.b,.end{{fill:#161616}}"
        ".lead{font-size:14px;fill:#525252}.ph{font-size:16px;font-weight:700}.who{font-size:15px;font-weight:700}"
        ".b{font-size:15px}.end{font-size:14px;font-weight:600}.num{font-size:13px;font-weight:700;fill:#fff}"
        ".zone{fill:#f4f4f4;stroke:#8d8d8d}.card{fill:#fff;stroke:#c6c6c6}.ln{stroke:#161616;stroke-width:1.5;fill:none}"
        ".arr{fill:#161616}.wide{fill:#fff;stroke:#161616;stroke-dasharray:4 3}.w{font-size:13px;font-weight:600;fill:#161616}"
        f"{light}.t-app{{fill:#525252}}"
        "@media (prefers-color-scheme:dark){.bg{fill:#161616}.h,.ph,.b,.end,.w{fill:#f4f4f4}.lead{fill:#c6c6c6}"
        ".zone{fill:#262626;stroke:#6f6f6f}.card{fill:#393939;stroke:#6f6f6f}.ln{stroke:#f4f4f4}.arr{fill:#f4f4f4}"
        f".wide{{fill:#393939;stroke:#f4f4f4}}{dark}.num{{fill:#161616}}.t-app{{fill:#c6c6c6}}}}")
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 {y}" width="400" height="{y}" role="img" aria-labelledby="t d">',
           f'<title id="t">{e(title)}</title>', f'<desc id="d">{e(" ".join(desc))}</desc>', f'<defs><style>{style}</style>',
           '<marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 L10 5 L0 10 z" class="arr"/></marker></defs>',
           f'<rect width="400" height="{y}" class="bg"/>',
           f'<text x="8" y="32" class="h">{e(title)}</text>',
           '<text x="8" y="56" class="lead">Each card names who acts. Dashed labels</text>',
           '<text x="8" y="74" class="lead">mark access to the whole account.</text>']
    path = os.path.join(OUT, "workplane-access-lifecycle.svg")
    with open(path, "w") as f:
        f.write("\n".join(out + p + ["</svg>"]) + "\n")
    print("wrote", path, os.path.getsize(path), "bytes")


if __name__ == "__main__":
    vibes_quickstart()
    vibes_flavor(True)
    vibes_flavor(False)
    vibes_architecture()
    workplane_quickstart()
    workplane_sso_cbr()
    access_lifecycle()
