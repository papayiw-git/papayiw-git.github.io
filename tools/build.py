"""Build the PAPAYIW portfolio site.  Usage: python tools/build.py

Every piece is one page at <section>/<slug>/live/index.html (the original, edited in place) with a
cover.webp beside it. This script writes the pages around them: the home page, one index per section,
one page per piece, 404.html, sitemap.xml and robots.txt.
"""
import html
import re
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ACCOUNT = "papayiwlab"
SITE = f"https://{ACCOUNT}.github.io"
SOURCE = f"https://github.com/{ACCOUNT}/{ACCOUNT}.github.io/blob/main"
MODEL = "Claude Opus 5.6"
DATE = "Dec 2026"
# papayiw.com is left out while its home page is compromised. Once it is clean, add:
#   ("Website", "papayiw.com", "https://papayiw.com/")
LINKS = [("Facebook", "papayiw.tech", "https://www.facebook.com/papayiw.tech"),
         ("Instagram", "@papayiw", "https://www.instagram.com/papayiw"),
         ("GitHub", ACCOUNT, f"https://github.com/{ACCOUNT}")]
FONTS = ("https://fonts.googleapis.com/css2?family=Google+Sans:wght@400;500;700"
         "&family=Google+Sans+Code:wght@400;500;700&display=swap")

# key: number, name, tag, lead, unit, label above the brief
SECTIONS = {
    "bench": ("01", "AI Benchmark", "BENCHMARK",
              "One detailed brief, one AI model, one HTML file. Open each result and test it yourself.", "piece", "The brief"),
    "motion": ("02", "3D Motion", "MOTION",
               "Scroll through machines that come apart, run and go back together in 3D.", "site", "The idea"),
    "apps": ("03", "Mini Apps", "APPS",
             "Small tools for everyday problems. They run in your browser and keep your data on your device.", "app", "What it solves"),
}

# section: (slug, title, tag, one-line summary, brief)
PIECES = {
    "bench": [
        ("v8-engine-cutaway", "V8 Engine Cutaway", "3D / ENGINEERING",
         "Slow a cross-plane V8 down until you can follow every stroke.",
         "Model a four-stroke, 90-degree V8 for a museum kiosk. The firing order, valve timing and piston motion must be mechanically correct, and a visitor must be able to slow it to a crawl and see which cylinder is on which stroke."),
        ("jelly-lock", "Jelly Canal Lock", "3D / SIMULATION",
         "Take a boat through a working canal lock set in lime jelly.",
         "Build a miniature canal lock set in a block of wobbling, translucent jelly, with a boat and a windmill. The lock has to work in the right order: gates, water level, then the boat."),
        ("house-plan-120", "120 m² House Plan", "DRAFTING",
         "An architect's floor plan, area schedule and 3D view from one set of data.",
         "Draw a single-storey family house with an outside footprint of exactly 10 by 12 metres. The plan, the area schedule and the 3D view must come from the same data, so they can never disagree."),
        ("tcp-congestion-control", "TCP Congestion Control", "EXPLAINER",
         "See why a network slows down, and how senders find a fair speed.",
         "Explain TCP congestion control with a running simulation that a newcomer can change and learn from."),
        ("spreadsheet-engine", "Spreadsheet Engine", "APP / LOGIC",
         "A spreadsheet with formulas, undo and cycle detection, in one file.",
         "Build a lightweight spreadsheet for a finance team that needs to trust every number, using plain JavaScript and no libraries. Correct recalculation matters more than features."),
    ],
    "motion": [
        ("inside-a-turbofan", "Inside a Turbofan", "THREE.JS",
         "Pull a jet engine apart along its axis and follow the air through it.",
         "A generic high-bypass turbofan, modelled entirely in code. Scroll to separate it, visit the fan, compressor, combustor and turbine, then put it back together and spool it up."),
        ("one-keystroke", "One Keystroke", "THREE.JS",
         "What happens inside a keyboard switch during a single press.",
         "A mechanical key switch, modelled entirely in code. Scroll to press it in slow motion and watch the spring, stem and contacts move together, then try the key yourself."),
    ],
    "apps": [
        ("parkpin", "ParkPin", "PARKING", "Save your level and bay, then see the way back to the car.",
         "Large car parks all look the same when you come back three hours later."),
        ("packwise", "Packwise", "TRAVEL", "Turn a trip into a packing list that explains itself.",
         "Packing from memory means forgetting something or going over the baggage limit."),
        ("is-it-expired", "IsItExpired", "FOOD", "Keep it, check it or bin it, with the reason why.",
         "Use-by and best-before mean different things, and people often mix them up."),
        ("waste-log", "WasteLog", "RESTAURANT", "Log what a kitchen throws away and see what it costs.",
         "Kitchens know they waste food, but rarely which items or reasons cost the most."),
        ("shiftnet", "ShiftNet", "DRIVERS", "What a driving shift really earns after fuel, wear and fees.",
         "The fare total looks good until you take off the costs of earning it."),
        ("round-house", "RoundHouse", "HOME", "See which room has been waiting longest.",
         "A chore list hides the rooms nobody has touched for weeks."),
        ("plant-id-care", "PlantIDCare", "PLANTS", "Name a houseplant by its leaves, then keep it alive.",
         "You cannot look up care advice for a plant you cannot name."),
        ("leftover-paint", "LeftoverPaint", "DIY", "Know which paint is on which wall, and if there is enough left.",
         "Years later, nobody remembers the colour code or whether the tin is still any use."),
    ],
}

e = html.escape


def digits(s):
    """Wrap digit runs so zeros render slashed in Google Sans Code."""
    return re.sub(r"(?<![\w#&])(\d[\d,.:%]*)", r'<span class="n">\1</span>', s)


def plural(n, unit):
    return f'<span class="n">{n}</span> {unit}{"" if n == 1 else "s"}'


def page(path, title, desc, body, crumbs=(), image="assets/papayiw-cover.webp"):
    up = "../" * path.count("/")
    canon = f"{SITE}/{path}"
    nav = "".join(f'<a href="{up}{k}/"{" aria-current=page" if crumbs and crumbs[0][0] == k else ""}>{e(v[1])}</a>'
                  for k, v in SECTIONS.items())
    crumb = ""
    if crumbs:
        parts = [f'<a href="{up}">Home</a>'] + [f'<a href="{up}{h}/">{e(t)}</a>' for h, t in crumbs[:-1]]
        crumb = '<nav class="crumb" aria-label="Breadcrumb">' + "<i>/</i>".join(parts + [f"<span>{e(crumbs[-1][1])}</span>"]) + "</nav>"
    full = title if title == "PAPAYIW" else f"{title} | PAPAYIW"
    links = "".join(f'<a href="{u}">{e(n)}</a>' for n, _, u in LINKS)
    out = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{e(full)}</title>
<meta name="description" content="{e(desc)}">
<link rel="canonical" href="{canon}">
<meta property="og:type" content="website">
<meta property="og:title" content="{e(full)}">
<meta property="og:description" content="{e(desc)}">
<meta property="og:url" content="{canon}">
<meta property="og:image" content="{SITE}/{image}">
<link rel="icon" href="{up}assets/favicon.webp" type="image/webp">
<link rel="apple-touch-icon" href="{up}assets/favicon.webp">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="{FONTS}">
<link rel="stylesheet" href="{up}assets/site.css">
</head>
<body>
<header class="top"><div class="wrap">
<a class="logo" href="{up or './'}"><img src="{up}assets/papayiw-logo.png" alt="PAPAYIW home" width="130" height="28"></a>
<nav class="menu" aria-label="Sections">{nav}</nav>
</div></header>
<main class="wrap">
{crumb}
{body}
</main>
<footer class="foot"><div class="wrap">
<span>PAPAYIW · Learn, test, build</span>
<nav class="links" aria-label="PAPAYIW channels">{links}</nav>
</div></footer>
</body>
</html>
"""
    dst = ROOT / path / "index.html"
    dst.parent.mkdir(parents=True, exist_ok=True)
    dst.write_text(out, encoding="utf-8", newline="\n")


def card(sec, p, up=""):
    slug, title, tag, line, _ = p
    return f"""<a class="card" href="{up}{sec}/{slug}/">
<span class="thumb" style="aspect-ratio:16 / 10"><img src="{up}{sec}/{slug}/cover.webp" alt="" decoding="async"></span>
<span class="ser">{e(tag)}</span>
<h3>{e(title)}</h3>
<p>{digits(e(line))}</p>
<span class="by">{e(MODEL)}</span>
</a>"""


def grid(sec, items, up=""):
    return f'<div class="grid{ {2: " two", 5: " five"}.get(len(items), "") }">' + "".join(card(sec, p, up) for p in items) + "</div>"


def write_section(sec):
    num, name, tag, lead, unit, brief_label = SECTIONS[sec]
    items = PIECES[sec]
    page(f"{sec}/", name, lead, f"""<section class="head">
<div class="idx"><span class="n">{num}</span></div>
<div><span class="kick">{tag}</span><h1>{e(name)}</h1><p class="lead">{e(lead)}</p><p class="meta">{plural(len(items), unit)} · made with {MODEL}</p></div>
</section>
{grid(sec, items, "../")}""", [(sec, name)])
    for i, p in enumerate(items):
        slug, title, ptag, line, brief = p
        nxt = items[(i + 1) % len(items)]
        page(f"{sec}/{slug}/", title, line, f"""<section class="head">
<div class="idx"><span class="n">{i + 1:02d}</span><small>{tag}</small></div>
<div><span class="kick">{e(ptag)}</span><h1>{digits(e(title))}</h1><p class="lead">{e(line)}</p>
<dl class="facts"><div><dt>MODEL</dt><dd>{MODEL}</dd></div><div><dt>MADE</dt><dd>{DATE}</dd></div></dl></div>
</section>
<div class="stage{'' if sec == 'bench' else ' tall'}"><iframe src="live/" title="{e(title)}" allow="fullscreen; autoplay; geolocation" allowfullscreen></iframe></div>
<p class="actions"><a class="btn" href="live/" target="_blank" rel="noopener">Open full screen</a> <a href="{SOURCE}/{sec}/{slug}/live/index.html">View the code</a></p>
<section class="block brief"><h2>{brief_label}</h2><p>{digits(e(brief))}</p></section>
<a class="next" href="../{nxt[0]}/"><span class="kick">NEXT</span><b>{e(nxt[1])}</b></a>""",
             [(sec, name), (slug, title)], f"{sec}/{slug}/cover.webp")


def write_home():
    cats = "".join(f"""<a class="cat" href="{k}/"><span class="no">{v[0]}</span><span class="kick">{v[2]}</span>
<h3>{e(v[1])}</h3><p>{e(v[3])}</p><b>{plural(len(PIECES[k]), v[4])} →</b></a>""" for k, v in SECTIONS.items())
    social = "".join(f'<a href="{u}"><small>{e(n)}</small>{e(v)}</a>' for n, v, u in LINKS)
    rows = "".join(f'<section class="block"><div class="rowhead"><h2>{e(SECTIONS[k][1])}</h2>'
                   f'<a href="{k}/">See all →</a></div>{grid(k, PIECES[k])}</section>' for k in ("motion", "bench", "apps"))
    desc = "3D websites, AI benchmark pieces and small apps by PAPAYIW. Every piece runs in your browser and names the AI model that made it."
    page("", "PAPAYIW", desc, f"""<section class="hero">
<div class="copy">
<span class="kick dark">LEARN · TEST · BUILD</span>
<h1>I give AI hard briefs and publish <mark>what it builds</mark></h1>
<p class="lead">3D machines, working simulations and small apps. Everything here runs in your browser, and every piece names the model that made it.</p>
<nav class="social" aria-label="PAPAYIW channels">{social}</nav>
</div>
<img class="me" src="assets/papayiw-profile.webp" alt="Illustration of PAPAYIW in a cap, holding a coffee" width="1080" height="1080">
</section>
<section class="cats">{cats}</section>
{rows}""")


def write_404():
    page("__404/", "Page not found", "Page not found", """<section class="head">
<div class="idx"><span class="n">404</span></div>
<div><h1>Page not found</h1><p class="lead">Go to the <a href="/">home page</a> or pick a section above.</p></div>
</section>""")
    txt = (ROOT / "__404" / "index.html").read_text(encoding="utf-8").replace('="../', '="/')
    (ROOT / "404.html").write_text(txt.replace("<head>", '<head>\n<meta name="robots" content="noindex">', 1), encoding="utf-8", newline="\n")
    shutil.rmtree(ROOT / "__404")


def main():
    urls = [""]
    for sec, items in PIECES.items():
        for p in items:
            d = ROOT / sec / p[0]
            for need in (d / "live" / "index.html", d / "cover.webp"):
                if not need.exists():
                    print("MISSING", need.relative_to(ROOT).as_posix())
        write_section(sec)
        urls += [f"{sec}/"] + [f"{sec}/{p[0]}/" for p in items]
    write_home()
    write_404()
    (ROOT / "sitemap.xml").write_text(
        '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        + "".join(f"<url><loc>{SITE}/{u}</loc></url>\n" for u in urls) + "</urlset>\n", encoding="utf-8", newline="\n")
    (ROOT / "robots.txt").write_text(f"User-agent: *\nAllow: /\nSitemap: {SITE}/sitemap.xml\n", encoding="utf-8", newline="\n")
    print("pages", len(urls), {k: len(v) for k, v in PIECES.items()})


if __name__ == "__main__":
    main()
