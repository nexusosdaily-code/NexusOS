"""Build the public executive paper, the merged-task catalogue PDF and the
Markdown reference from generated-artifacts/merged-tasks.json.

Usage: python3 tools/task-catalogue/build_paper.py <tests_passed>
"""
import collections
import datetime as dt
import os
import sys
from xml.sax.saxutils import escape

from reportlab.graphics.charts.barcharts import HorizontalBarChart, VerticalBarChart
from reportlab.graphics.shapes import Drawing, String
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (KeepTogether, NextPageTemplate, PageBreak, PageTemplate, Frame,
                                BaseDocTemplate, Paragraph, Spacer, Table, TableStyle)

sys.path.insert(0, os.path.dirname(__file__))
import classify  # noqa: E402

FONT_DIR = "/usr/share/fonts/truetype/dejavu"
pdfmetrics.registerFont(TTFont("Sans", f"{FONT_DIR}/DejaVuSans.ttf"))
pdfmetrics.registerFont(TTFont("Sans-Bold", f"{FONT_DIR}/DejaVuSans-Bold.ttf"))
pdfmetrics.registerFont(TTFont("Serif", f"{FONT_DIR}/DejaVuSerif.ttf"))
pdfmetrics.registerFont(TTFont("Serif-Bold", f"{FONT_DIR}/DejaVuSerif-Bold.ttf"))
pdfmetrics.registerFontFamily("Sans", normal="Sans", bold="Sans-Bold", italic="Sans", boldItalic="Sans-Bold")

NAVY = colors.HexColor("#0f2a3d")
TEAL = colors.HexColor("#1e6b5c")
MINT = colors.HexColor("#d8ece5")
SAND = colors.HexColor("#f4f2ea")
INK = colors.HexColor("#22313a")
MUTED = colors.HexColor("#5d6b72")
RULE = colors.HexColor("#c9d3d0")

ISSUED = "9 December 2026"
OUT_DIR = "generated-artifacts"
PAPER = f"{OUT_DIR}/NexusOS-Executive-Paper-Dec-2026.pdf"
CATALOGUE = f"{OUT_DIR}/NexusOS-Built-Task-Catalogue-Dec-2026.pdf"
MARKDOWN = "docs/merged-task-catalogue.md"

S = {
    "h1": ParagraphStyle("h1", fontName="Serif-Bold", fontSize=20, leading=25, textColor=NAVY, spaceBefore=4, spaceAfter=10),
    "h2": ParagraphStyle("h2", fontName="Serif-Bold", fontSize=14, leading=18, textColor=TEAL, spaceBefore=12, spaceAfter=6),
    "h3": ParagraphStyle("h3", fontName="Sans-Bold", fontSize=10.5, leading=14, textColor=NAVY, spaceBefore=8, spaceAfter=3),
    "body": ParagraphStyle("body", fontName="Sans", fontSize=9.6, leading=14.2, textColor=INK, spaceAfter=6),
    "bullet": ParagraphStyle("bullet", fontName="Sans", fontSize=9.4, leading=13.6, textColor=INK, leftIndent=12, bulletIndent=2, spaceAfter=2.5),
    "small": ParagraphStyle("small", fontName="Sans", fontSize=8, leading=11, textColor=MUTED),
    "cell": ParagraphStyle("cell", fontName="Sans", fontSize=8, leading=10.4, textColor=INK),
    "cellb": ParagraphStyle("cellb", fontName="Sans-Bold", fontSize=8, leading=10.4, textColor=colors.white),
    "figure": ParagraphStyle("figure", fontName="Sans-Bold", fontSize=20, leading=24, textColor=TEAL, alignment=TA_CENTER),
    "figlabel": ParagraphStyle("figlabel", fontName="Sans", fontSize=8, leading=10.5, textColor=MUTED, alignment=TA_CENTER),
}

AREA_ORDER = [
    "encryption", "verify", "wls", "finance", "governance", "comms", "security", "site", "physics", "platform", "other",
]
AREA_NAMES = {k: n for k, n, _ in classify.AREAS}
AREA_NAMES["other"] = "Guide Assistant & Other"

HIGHLIGHTS = {
    "encryption": [
        "On-device encryption for Wave Vault: files are locked in the browser with post-quantum keys (ML-KEM-768 / ML-DSA-65) before upload, so our storage only holds the locked version.",
        "Private sharing that recipients can actually open, with a published public key for one-click sharing and “waiting” shares that finish automatically once the recipient is ready.",
        "Locked file names and folders are now hidden from the server; only the owner and recipients see them.",
        "Near-zero setup: the key is created automatically, a recovery file can be saved inside Wave Vault, and a second device can be added with a one-time code and matching words.",
        "A plain-language table explains what the sender, recipient, our server, mirrors and network observers can each see.",
    ],
    "verify": [
        "A separate WLS Verifier at wls-verify.live: a static site with no cookies that checks proofs offline. Its served files were byte-matched against our latest reproducible release on 9 December 2026.",
        "Signed proofs for live transfers and contract signing, with direct links to the exact Explorer block.",
        "A Stage 0 capability and trust inventory that fingerprints our source, so unreviewed changes are caught before publishing.",
        "A first ledger-history checker (Stage 4, step 1) that checks a whole history for consistency.",
    ],
    "wls": [
        "Python programs run through WavelengthScript, including if/elif/else, and/or/not, and safe handling of printed output when a later step fails.",
        "A Unicode catalogue of modern and ancient scripts with exact, reversible per-character coordinates and official names.",
        "Bounded maps and sets, reusable libraries, fractional measurements and bounded binary hashing for larger inputs.",
        "Portable replay and a strict import contract, so the same compiled program produces the same result outside NexusOS.",
    ],
    "finance": [
        "Staking and Lightning flows rebuilt around verified receipts, with fees and older balance changes routed through one audited workflow.",
        "Held sats protected from older wallet operations; withdrawals reconciled only against verified provider evidence.",
        "Wallet history links each new entry to its exact Explorer block and labels pre-workflow entries as historical records.",
        "External payments reopen only after proven Bitcoin funding; errors are never treated as proof of non-payment.",
    ],
    "governance": [
        "A public Constitution page with an on-chain seal, full amendment text and a compliance dashboard anyone can view without signing in.",
        "Protected governance changes designed to require three independent approvals; community reviewer elections and dispute handling.",
        "Wave Agreement: a guided way to write, discuss, amend and sign the same words with other registered people.",
    ],
    "comms": [
        "Private two-way video calls, microphone-only joining, and live broadcasting tested between Safari and Android.",
        "Uploads with public or private P2P broadcasting, and manual publishing to connected social accounts.",
        "Encrypted P2P notes alongside, or independent of, file transfers.",
    ],
    "security": [
        "Known data scrapers and reconnaissance tools blocked at the HTTP layer, with alerting that survives restarts.",
        "Routine logs minimised: sensitive URL values and hostile text kept out of alerts and records.",
        "Pull requests require successful safeguards before merging; dependency vulnerabilities fixed (164 in one sweep).",
    ],
    "site": [
        "wnsp.io established as the single canonical domain, with consistent metadata, structured data and sitemaps.",
        "Accessibility work for enlarged text, custom spacing, high-contrast mode, keyboard and touch use on phones.",
        "Faster loading through preloading and a smaller stylesheet for mobile.",
    ],
    "physics": [
        "Research and learning pages (the Act sequence, Oscillating Quanta, Hardware Lab), with quantum-state explanations corrected before promotion.",
        "These pages present the project’s theory and teaching material; they are not experimental proof.",
    ],
    "platform": [
        "Native-browser checks across Chromium, Firefox and WebKit, with strict isolation and cleanup evidence.",
        "Every publish reruns the full automated test suite; a failed test blocks the release.",
    ],
}

LIMITS = [
    "<b>Encryption protects contents, not everything.</b> File size, times, owner and who a file is shared with are still visible to our server, so it can deliver files and enforce access.",
    "<b>The website code comes from us.</b> People currently trust that the code delivered to their browser is the reviewed code. Independent release checking is an ongoing goal.",
    "<b>wls-verify.live is hosted in the founder’s account.</b> It is one mirror of a reproducible release, not yet an independently operated service. Our goal is community operation.",
    "<b>No system-wide security clearance is claimed.</b> Scanner findings are documented and reviewed. Third-party review is planned after internal work is complete.",
    "<b>Research pages are not experimental proof.</b> Hardware milestones describe electrically tested prototypes only.",
    "<b>Revoking access cannot erase copies</b> a recipient has already downloaded.",
]


def para(text, style="body"):
    return Paragraph(text, S[style])


def bullets(items):
    return [Paragraph(escape(i) if "<b>" not in i else i, S["bullet"], bulletText="•") for i in items]


def on_page(canvas, doc, title):
    canvas.saveState()
    w, h = A4
    canvas.setFillColor(NAVY)
    canvas.rect(0, h - 11 * mm, w, 11 * mm, stroke=0, fill=1)
    canvas.setFillColor(colors.white)
    canvas.setFont("Sans-Bold", 8)
    canvas.drawString(18 * mm, h - 7 * mm, "NexusOS")
    canvas.setFont("Sans", 8)
    canvas.drawRightString(w - 18 * mm, h - 7 * mm, title)
    canvas.setStrokeColor(RULE)
    canvas.line(18 * mm, 14 * mm, w - 18 * mm, 14 * mm)
    canvas.setFillColor(MUTED)
    canvas.setFont("Sans", 7.5)
    canvas.drawString(18 * mm, 9.5 * mm, f"wnsp.io · Issued {ISSUED}")
    canvas.drawRightString(w - 18 * mm, 9.5 * mm, f"Page {doc.page}")
    canvas.restoreState()


def on_cover(canvas, doc, title, subtitle, lines):
    canvas.saveState()
    w, h = A4
    canvas.setFillColor(NAVY)
    canvas.rect(0, 0, w, h, stroke=0, fill=1)
    canvas.setFillColor(TEAL)
    canvas.rect(0, h * 0.36, w, 3 * mm, stroke=0, fill=1)
    # wave motif
    canvas.setStrokeColor(colors.HexColor("#2f8f7b"))
    canvas.setLineWidth(0.6)
    import math
    for k in range(7):
        p = canvas.beginPath()
        amp = 6 + k * 3
        y0 = h * 0.62 + k * 9
        p.moveTo(0, y0)
        for x in range(0, int(w) + 4, 4):
            p.lineTo(x, y0 + amp * math.sin(x / (38 + k * 6) + k))
        canvas.drawPath(p, stroke=1, fill=0)
    canvas.setFillColor(MINT)
    canvas.setFont("Sans-Bold", 10)
    canvas.drawString(22 * mm, h - 30 * mm, "NEXUSOS · DEVELOPMENT RECORD")
    canvas.setFillColor(colors.white)
    canvas.setFont("Serif-Bold", 30)
    y = h * 0.47
    for line in title:
        canvas.drawString(22 * mm, y, line)
        y -= 36
    canvas.setFont("Sans", 12.5)
    canvas.setFillColor(MINT)
    canvas.drawString(22 * mm, h * 0.36 - 14 * mm, subtitle)
    canvas.setFont("Sans", 9.5)
    canvas.setFillColor(colors.white)
    y = 40 * mm
    for line in lines:
        canvas.drawString(22 * mm, y, line)
        y -= 13
    canvas.restoreState()


def make_doc(path, title, cover_title, cover_sub, cover_lines):
    doc = BaseDocTemplate(path, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm,
                          topMargin=20 * mm, bottomMargin=20 * mm, title=title,
                          author="NexusOS", subject=title, creator="NexusOS")
    frame = Frame(doc.leftMargin, doc.bottomMargin, doc.width, doc.height, id="f")
    doc.addPageTemplates([
        PageTemplate(id="cover", frames=[frame], onPage=lambda c, d: on_cover(c, d, cover_title, cover_sub, cover_lines)),
        PageTemplate(id="body", frames=[frame], onPage=lambda c, d: on_page(c, d, title)),
    ])
    return doc


def styled_table(data, widths, zebra=True, header=True):
    t = Table(data, colWidths=widths, repeatRows=1 if header else 0)
    style = [
        ("FONT", (0, 0), (-1, -1), "Sans", 8),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 3.2),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3.2),
        ("LINEBELOW", (0, 0), (-1, -1), 0.3, RULE),
    ]
    if header:
        style += [("BACKGROUND", (0, 0), (-1, 0), NAVY)]
    if zebra:
        for r in range(1, len(data)):
            if r % 2 == 0:
                style.append(("BACKGROUND", (0, r), (-1, r), SAND))
    t.setStyle(TableStyle(style))
    return t


def area_chart(counts):
    keys = [k for k in AREA_ORDER if counts.get(k)]
    keys.reverse()
    d = Drawing(170 * mm, 9 * mm * len(keys) + 12 * mm)
    c = HorizontalBarChart()
    c.x, c.y = 62 * mm, 6 * mm
    c.width, c.height = 100 * mm, 9 * mm * len(keys)
    c.data = [[counts[k]["Feature"] for k in keys], [counts[k]["Safeguard"] for k in keys]]
    c.categoryAxis.categoryNames = [AREA_NAMES[k] for k in keys]
    c.categoryAxis.labels.fontName = "Sans"
    c.categoryAxis.labels.fontSize = 7
    c.categoryAxis.labels.boxAnchor = "e"
    c.categoryAxis.labels.dx = -3
    c.valueAxis.labels.fontName = "Sans"
    c.valueAxis.labels.fontSize = 7
    c.valueAxis.valueMin = 0
    c.categoryAxis.style = "stacked"
    c.bars[0].fillColor = TEAL
    c.bars[1].fillColor = colors.HexColor("#9cc7bb")
    c.bars.strokeColor = None
    c.barSpacing = 1
    d.add(c)
    d.add(String(62 * mm, 9 * mm * len(keys) + 9 * mm, "■ Built features", fontName="Sans", fontSize=7.5, fillColor=TEAL))
    d.add(String(95 * mm, 9 * mm * len(keys) + 9 * mm, "■ Safeguards and checks", fontName="Sans", fontSize=7.5, fillColor=colors.HexColor("#6fae9d")))
    return d


def month_chart(months):
    keys = sorted(months)
    d = Drawing(170 * mm, 62 * mm)
    c = VerticalBarChart()
    c.x, c.y = 14 * mm, 10 * mm
    c.width, c.height = 150 * mm, 46 * mm
    c.data = [[months[k] for k in keys]]
    c.categoryAxis.categoryNames = [dt.date(int(k[:4]), int(k[5:]), 1).strftime("%b") for k in keys]
    c.categoryAxis.labels.fontName = "Sans"
    c.categoryAxis.labels.fontSize = 7.5
    c.valueAxis.labels.fontName = "Sans"
    c.valueAxis.labels.fontSize = 7
    c.valueAxis.valueMin = 0
    c.bars[0].fillColor = TEAL
    c.bars.strokeColor = None
    c.barLabelFormat = "%d"
    c.barLabels.fontName = "Sans"
    c.barLabels.fontSize = 7
    c.barLabels.nudge = 6
    d.add(c)
    return d


def build_paper(rows, tests_passed):
    total = len(rows)
    feats = sum(r["kind"] == "Feature" for r in rows)
    safes = total - feats
    counts = collections.defaultdict(lambda: {"Feature": 0, "Safeguard": 0})
    for r in rows:
        counts[r["area_key"]][r["kind"]] += 1
    months = collections.Counter(r["month"] for r in rows)
    first = dt.date(int(min(months)[:4]), int(min(months)[5:]), 1).strftime("%B %Y")

    doc = make_doc(PAPER, "Executive Paper · December 2026", ["What we have built,", "and how we check it"],
                   f"Executive paper · {total:,} built improvements · {first} – December 2026",
                   [f"Issued {ISSUED}", "Prepared by the NexusOS team · wnsp.io",
                    "Companion reference: NexusOS Built Task Catalogue (December 2026)"])
    story = [NextPageTemplate("body"), PageBreak()]

    story.append(para("Executive summary", "h1"))
    story.append(para(
        f"Since {first}, we have completed and merged <b>{total:,}</b> pieces of work into NexusOS. "
        f"<b>{feats:,}</b> of them are built features and improvements that people can use. "
        f"<b>{safes:,}</b> are safeguards: automated checks that confirm something works and keep it from "
        "quietly breaking later. That ratio is deliberate. For every new capability, we added more than one "
        "check to protect it."))
    story.append(para(
        "This paper summarises what that work delivered, area by area. It also explains how we check it before "
        "anything goes live and where our guarantees honestly stop. The companion catalogue lists every merged "
        "task by number, title and month, so anyone can trace a claim here back to the work behind it."))
    figs = [[para(f"{total:,}", "figure"), para(f"{feats:,}", "figure"), para(f"{safes:,}", "figure"),
             para(tests_passed, "figure")],
            [para("tasks completed and merged", "figlabel"), para("built features", "figlabel"),
             para("safeguards and checks", "figlabel"), para("automated tests passed in the latest pre-publish run", "figlabel")]]
    ft = Table(figs, colWidths=[43 * mm] * 4)
    ft.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), MINT), ("BOX", (0, 0), (-1, -1), 0.5, TEAL),
                            ("INNERGRID", (0, 0), (-1, -1), 0.25, colors.white), ("TOPPADDING", (0, 0), (-1, -1), 6),
                            ("BOTTOMPADDING", (0, 0), (-1, -1), 6), ("VALIGN", (0, 0), (-1, -1), "MIDDLE")]))
    story += [Spacer(1, 6), ft, Spacer(1, 10)]

    story.append(para("Where the work went", "h2"))
    story.append(area_chart(counts))
    data = [[para("Area", "cellb"), para("Built features", "cellb"), para("Safeguards", "cellb"), para("Total", "cellb")]]
    for k in AREA_ORDER:
        if k in counts:
            c = counts[k]
            data.append([para(AREA_NAMES[k], "cell"), str(c["Feature"]), str(c["Safeguard"]), str(c["Feature"] + c["Safeguard"])])
    data.append([para("<b>All areas</b>", "cell"), f"{feats:,}", f"{safes:,}", f"{total:,}"])
    story.append(styled_table(data, [86 * mm, 28 * mm, 28 * mm, 28 * mm]))
    story.append(para("Areas are assigned from each task’s title. A task that touches several areas is counted once, in its main area.", "small"))

    story.append(para("Pace of delivery", "h2"))
    story.append(month_chart(months))
    story.append(para("Merged tasks by the month they were planned. September 2026 shows no new tasks.", "small"))

    story.append(PageBreak())
    story.append(para("Highlights by area", "h1"))
    for k in AREA_ORDER:
        if k in HIGHLIGHTS:
            c = counts[k]
            block = [para(f"{AREA_NAMES[k]}  <font color='#5d6b72' size='8'>· {c['Feature'] + c['Safeguard']} tasks</font>", "h3")]
            block += bullets(HIGHLIGHTS[k])
            story.append(KeepTogether(block))

    story.append(para("How we check our work", "h1"))
    for item in [
        f"<b>Full test suite before every publish.</b> The hosted publishing step reruns the complete automated suite. The latest pre-publish run passed {tests_passed} tests, and a single failure blocks the release.",
        "<b>A fingerprinted development record.</b> Our Stage 0 inventory fingerprints the source. When pages or routes change, the record must be refreshed with the founder’s approval before publishing.",
        "<b>Byte-for-byte verifier parity.</b> Before each wnsp.io release we confirm that wls-verify.live serves exactly the files in our latest reproducible verifier release, and that the inputs it is built from have not changed. On 9 December 2026, all 7 served files matched and none of the 67 inputs had changed.",
        "<b>Security scans after builds.</b> We run dependency, static-code and privacy data-flow scans and review every critical and high finding.",
        "<b>Honest wording.</b> We separate what is built, what is tested and what is planned, and we correct earlier overstatements when we find them.",
    ]:
        story.append(Paragraph(item, S["bullet"], bulletText="•"))

    story.append(para("Where our guarantees stop", "h2"))
    story.append(para("We publish these limits so nobody relies on a promise we have not earned."))
    story += bullets(LIMITS)

    story.append(para("How to check this yourself", "h2"))
    story += bullets([
        "Use NexusOS at wnsp.io. Wave Vault includes a “What each party can see” table for locked files.",
        "Check proofs offline with the separate WLS Verifier at wls-verify.live, and compare its files with the published release fingerprint.",
        "Look up any task number in the companion NexusOS Built Task Catalogue.",
    ])
    story.append(Spacer(1, 8))
    story.append(para(f"Figures are taken from our project task record and the pre-publish run on {ISSUED}.", "small"))
    doc.build(story)


def build_catalogue(rows):
    by_area = collections.defaultdict(list)
    for r in rows:
        by_area[r["area_key"]].append(r)
    total = len(rows)
    doc = make_doc(CATALOGUE, "Built Task Catalogue · December 2026", ["Built Task", "Catalogue"],
                   f"Every merged NexusOS task · {total:,} entries · grouped by area",
                   [f"Issued {ISSUED}", "Companion to the NexusOS Executive Paper (December 2026)", "wnsp.io"])
    story = [NextPageTemplate("body"), PageBreak(), para("About this catalogue", "h1")]
    story.append(para(
        f"This catalogue lists all <b>{total:,}</b> tasks that were completed and merged into NexusOS up to {ISSUED}. "
        "Tasks are grouped by area, then listed by task number. <b>Feature</b> means something people can use. "
        "<b>Safeguard</b> means an automated check that confirms behaviour or keeps it from breaking later. "
        "Many safeguard titles start with “Confirm” or “Catch a future…”; they describe the mistake each check prevents."))
    story.append(para("Titles are the original working titles, so some are technical. Proposed or archived tasks are not included."))
    idx = [[para("Area", "cellb"), para("Entries", "cellb")]] + [
        [para(AREA_NAMES[k], "cell"), str(len(by_area[k]))] for k in AREA_ORDER if by_area.get(k)]
    story.append(styled_table(idx, [120 * mm, 30 * mm]))
    for k in AREA_ORDER:
        items = by_area.get(k)
        if not items:
            continue
        story.append(PageBreak())
        story.append(para(f"{AREA_NAMES[k]} <font size='10' color='#5d6b72'>· {len(items)} tasks</font>", "h2"))
        data = [[para("#", "cellb"), para("Task", "cellb"), para("Type", "cellb"), para("Month", "cellb")]]
        for r in items:
            data.append([str(r["ref"]), para(escape(r["title"]), "cell"), r["kind"], r["month"]])
        story.append(styled_table(data, [14 * mm, 120 * mm, 20 * mm, 18 * mm]))
    doc.build(story)


def build_markdown(rows, tests_passed):
    by_area = collections.defaultdict(list)
    for r in rows:
        by_area[r["area_key"]].append(r)
    feats = sum(r["kind"] == "Feature" for r in rows)
    lines = [
        "# NexusOS built task catalogue",
        "",
        f"Issued {ISSUED}. All {len(rows):,} merged tasks: {feats:,} built features and {len(rows) - feats:,} safeguards.",
        "Grouped by area (assigned from each title) and listed by task number. The public PDFs are generated by",
        "`tools/task-catalogue/build_paper.py` from an export of the project task record.",
        "",
        "| Area | Entries |",
        "|---|---|",
    ]
    for k in AREA_ORDER:
        if by_area.get(k):
            lines.append(f"| {AREA_NAMES[k]} | {len(by_area[k])} |")
    for k in AREA_ORDER:
        if not by_area.get(k):
            continue
        lines += ["", f"## {AREA_NAMES[k]}", "", "| # | Task | Type | Month |", "|---|---|---|---|"]
        for r in by_area[k]:
            lines.append(f"| {r['ref']} | {r['title'].replace('|', '/')} | {r['kind']} | {r['month']} |")
    with open(MARKDOWN, "w", encoding="utf8") as f:
        f.write("\n".join(lines) + "\n")


if __name__ == "__main__":
    tests = sys.argv[1] if len(sys.argv) > 1 else "18,841"
    rows = classify.load()
    build_paper(rows, tests)
    build_catalogue(rows)
    build_markdown(rows, tests)
    print("ok", len(rows))
