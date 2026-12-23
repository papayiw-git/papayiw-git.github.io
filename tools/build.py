"""Build the PAPAYIW portfolio site.  Usage: python tools/build.py

Every piece is one page at <section>/<slug>/live/index.html (the original, edited in place) with a
cover.webp beside it. This script writes the pages around them: the home page, one index per section,
one page per piece, 404.html, sitemap.xml and robots.txt. English is at /, Thai is at /th/.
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
PLAT = "https://platprompt.github.io/"
# papayiw.com is left out while its home page is compromised. Once it is clean, add:
#   ("Website", "papayiw.com", "https://papayiw.com/")
LINKS = [("Facebook", "papayiw.tech", "https://www.facebook.com/papayiw.tech"),
         ("Instagram", "@papayiw", "https://www.instagram.com/papayiw"),
         ("GitHub", ACCOUNT, f"https://github.com/{ACCOUNT}"),
         ("PlatPrompt", "platprompt", PLAT)]
FONTS = ("https://fonts.googleapis.com/css2?family=Google+Sans:wght@400;500;700"
         "&family=Google+Sans+Code:wght@400;500;700{}&display=swap")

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

# Thai copy for the pages around the pieces. The pieces themselves are in English.
SECTIONS_TH = {
    "bench": ("01", "งานทดสอบ AI", "BENCHMARK",
              "ให้โจทย์ละเอียดกับ AI หนึ่งโมเดล แล้วได้กลับมาเป็นไฟล์ HTML ไฟล์เดียว เปิดลองเล่นได้ทุกชิ้น", "ชิ้น", "โจทย์"),
    "motion": ("02", "เว็บ 3D", "MOTION",
               "เลื่อนหน้าจอเพื่อดูเครื่องจักรแยกชิ้นส่วน ทำงาน แล้วประกอบกลับ", "เว็บ", "ไอเดีย"),
    "apps": ("03", "แอปเล็ก ๆ", "APPS",
             "เครื่องมือช่วยเรื่องจุกจิกในแต่ละวัน ใช้ในเบราว์เซอร์ได้เลย ข้อมูลเก็บอยู่ในเครื่องคุณ", "แอป", "ช่วยแก้อะไร"),
}
PIECES_TH = {  # slug: (title, line, brief)
    "v8-engine-cutaway": ("ผ่าเครื่องยนต์ V8", "หมุนเครื่อง V8 ให้ช้าลงจนดูทันทุกจังหวะ",
        "ทำโมเดลเครื่องยนต์ V8 สี่จังหวะสำหรับจอในพิพิธภัณฑ์ ลำดับจุดระเบิด วาล์ว และลูกสูบต้องทำงานถูกต้องตามจริง ผู้ชมต้องหมุนช้า ๆ แล้วดูออกว่าสูบไหนอยู่จังหวะไหน"),
    "jelly-lock": ("ประตูน้ำเยลลี่", "พาเรือผ่านประตูน้ำที่ฝังอยู่ในก้อนเยลลี่",
        "ทำประตูน้ำจำลองในก้อนเยลลี่ใสที่เด้งได้ มีเรือกับกังหันลม และประตูน้ำต้องทำงานตามลำดับจริง คือเปิดปิดประตู ปรับระดับน้ำ แล้วเรือจึงผ่านได้"),
    "house-plan-120": ("แบบบ้าน 120 ตร.ม.", "แปลนบ้าน ตารางพื้นที่ และภาพ 3D จากข้อมูลชุดเดียวกัน",
        "เขียนแบบบ้านชั้นเดียวขนาด 10 x 12 เมตรพอดี แปลน ตารางพื้นที่ และภาพ 3D ต้องมาจากข้อมูลชุดเดียวกัน ตัวเลขจึงไม่มีทางขัดกัน"),
    "tcp-congestion-control": ("ทำไมเน็ตถึงช้า", "ดูว่าเน็ตติดขัดเพราะอะไร และเครื่องส่งปรับความเร็วอย่างไร",
        "อธิบายวิธีที่ TCP รับมือกับเครือข่ายที่แน่น ด้วยแบบจำลองที่คนเพิ่งเริ่มเรียนปรับค่าเองและดูผลได้ทันที"),
    "spreadsheet-engine": ("โปรแกรมตารางคำนวณ", "ตารางคำนวณที่มีสูตร ย้อนกลับได้ และเตือนเมื่อสูตรวนกัน ในไฟล์เดียว",
        "ทำตารางคำนวณขนาดเล็กให้ทีมบัญชีที่ต้องเชื่อถือได้ทุกตัวเลข ใช้ JavaScript ล้วน ให้ความถูกต้องของการคำนวณสำคัญกว่าลูกเล่น"),
    "inside-a-turbofan": ("ข้างในเครื่องยนต์เจ็ต", "แยกเครื่องยนต์เจ็ตออกทีละส่วน แล้วตามดูลมที่ไหลผ่าน",
        "เครื่องยนต์เทอร์โบแฟนที่สร้างจากโค้ดทั้งหมด เลื่อนหน้าจอเพื่อแยกชิ้นส่วน ดูใบพัดหน้า ส่วนอัดอากาศ ห้องเผาไหม้ และกังหัน แล้วประกอบกลับและเดินเครื่อง"),
    "one-keystroke": ("กดปุ่มหนึ่งครั้ง", "ดูว่าเกิดอะไรขึ้นข้างในปุ่มคีย์บอร์ดตอนกดหนึ่งครั้ง",
        "สวิตช์คีย์บอร์ดที่สร้างจากโค้ดทั้งหมด เลื่อนหน้าจอเพื่อกดแบบช้ามาก ดูสปริง แกน และหน้าสัมผัสขยับพร้อมกัน แล้วลองกดเองตอนท้าย"),
    "parkpin": ("ParkPin", "จดชั้นกับช่องจอดไว้ แล้วดูทางเดินกลับไปที่รถ", "ลานจอดรถใหญ่ ๆ หน้าตาเหมือนกันหมดเมื่อกลับมาอีกทีในสามชั่วโมง"),
    "packwise": ("Packwise", "บอกว่าจะไปไหน แล้วได้รายการจัดกระเป๋าพร้อมเหตุผล", "จัดกระเป๋าจากความจำ มักลืมของหรือไม่ก็น้ำหนักเกิน"),
    "is-it-expired": ("IsItExpired", "เก็บไว้ ดูก่อน หรือทิ้ง พร้อมบอกเหตุผล", "วันหมดอายุกับวันที่ควรบริโภคก่อนไม่เหมือนกัน แต่คนมักสับสน"),
    "waste-log": ("WasteLog", "จดของที่ครัวทิ้ง แล้วดูว่าเสียเงินไปเท่าไร", "ครัวรู้ว่ามีของทิ้งทุกวัน แต่มักไม่รู้ว่าอะไรทำให้เสียเงินมากที่สุด"),
    "shiftnet": ("ShiftNet", "ขับรถหนึ่งกะ เหลือเงินจริงเท่าไรหลังหักทุกอย่าง", "ยอดค่าโดยสารดูเยอะ จนกว่าจะหักค่าน้ำมัน ค่าสึกหรอ และค่าแพลตฟอร์ม"),
    "round-house": ("RoundHouse", "ดูว่าห้องไหนในบ้านไม่ได้ทำความสะอาดนานที่สุด", "รายการงานบ้านยาว ๆ ทำให้มองไม่เห็นห้องที่ไม่มีใครแตะมาหลายสัปดาห์"),
    "plant-id-care": ("PlantIDCare", "ดูจากใบว่าเป็นต้นอะไร แล้วดูแลให้รอด", "ถ้าไม่รู้ชื่อต้นไม้ ก็หาวิธีดูแลไม่ได้"),
    "leftover-paint": ("LeftoverPaint", "รู้ว่าผนังไหนใช้สีอะไร และสีที่เหลือพอไหม", "ผ่านไปไม่กี่ปี ก็ไม่มีใครจำรหัสสีหรือรู้ว่าสีในกระป๋องยังพอใช้ไหม"),
}
UI = {
    "en": dict(home="Home", home_alt="PAPAYIW home", crumb="Breadcrumb", sections="Sections", channels="PAPAYIW channels", foot="Learn, test, build",
               made="made with", model="MODEL", date="MADE", when="Dec 2026", full="Open full screen", code="View the code", nxt="NEXT", all="See all",
               h1="I give AI hard briefs and publish <mark>what it builds</mark>",
               lead="3D machines, working simulations and small apps. Everything here runs in your browser, and every piece names the model that made it.",
               desc="3D websites, AI benchmark pieces and small apps by PAPAYIW. Every piece runs in your browser and names the AI model that made it.",
               me="Illustration of PAPAYIW in a cap, holding a coffee", note=""),
    "th": dict(home="หน้าแรก", home_alt="หน้าแรก PAPAYIW", crumb="ตำแหน่งในเว็บ", sections="หมวดงาน", channels="ช่องทางของ PAPAYIW", foot="เรียนรู้ ทดลอง สร้างจริง",
               made="ทำด้วย", model="โมเดล", date="ทำเมื่อ", when="ธ.ค. 2026", full="เปิดเต็มจอ", code="ดูโค้ด", nxt="ชิ้นถัดไป", all="ดูทั้งหมด",
               h1="ให้โจทย์ยาก ๆ กับ AI แล้วเอา <mark>สิ่งที่มันสร้าง</mark> มาให้ลองเล่น",
               lead="เครื่องจักร 3D แบบจำลองที่ทำงานจริง และแอปเล็ก ๆ ทุกชิ้นเปิดในเบราว์เซอร์ได้เลย และบอกไว้ว่าโมเดลไหนเป็นคนทำ",
               desc="เว็บ 3D งานทดสอบ AI และแอปเล็ก ๆ ของ PAPAYIW ทุกชิ้นเปิดเล่นในเบราว์เซอร์ได้ และบอกชื่อโมเดล AI ที่ใช้ทำ",
               me="ภาพวาด PAPAYIW สวมหมวกแก๊ป ถือกาแฟ", note='<p class="meta">ตัวผลงานเป็นภาษาอังกฤษ</p>'),
}

e = html.escape


def text(lang):
    """Section and piece copy in one language, in the shape the page writers use."""
    if lang == "en":
        return SECTIONS, PIECES
    return SECTIONS_TH, {k: [(p[0], *PIECES_TH[p[0]][:1], p[2], *PIECES_TH[p[0]][1:]) for p in v] for k, v in PIECES.items()}


def digits(s):
    """Wrap digit runs so zeros render slashed in Google Sans Code."""
    return re.sub(r"(?<![\w#&])(\d[\d,.:%]*)", r'<span class="n">\1</span>', s)


def count(n, unit, lang):
    return f'<span class="n">{n}</span> {unit}{"s" if lang == "en" and n != 1 else ""}'


def page(lang, path, title, desc, body, crumbs=(), image="assets/papayiw-cover.webp"):
    u, sections = UI[lang], text(lang)[0]
    pre = "" if lang == "en" else "th/"
    up = "../" * (pre + path).count("/")          # site root
    home = up + pre or "./"                       # front page in this language
    canon = f"{SITE}/{pre}{path}"
    nav = "".join(f'<a href="{up}{pre}{k}/"{" aria-current=page" if crumbs and crumbs[0][0] == k else ""}>{e(v[1])}</a>'
                  for k, v in sections.items())
    switch = "/".join(f'<a href="{up}{q}{path}" lang="{c}" hreflang="{c}" aria-label="{full}"{" aria-current=true" if c == lang else ""}>{short}</a>'
                      if up + q + path else f'<a href="./" lang="{c}" hreflang="{c}" aria-label="{full}" aria-current="true">{short}</a>'
                      for c, q, short, full in (("en", "", "EN", "English"), ("th", "th/", "ไทย", "ภาษาไทย")))
    crumb = ""
    if crumbs:
        parts = [f'<a href="{home}">{u["home"]}</a>'] + [f'<a href="{up}{pre}{h}/">{e(t)}</a>' for h, t in crumbs[:-1]]
        crumb = f'<nav class="crumb" aria-label="{u["crumb"]}">' + "<i>/</i>".join(parts + [f"<span>{e(crumbs[-1][1])}</span>"]) + "</nav>"
    full = title if title == "PAPAYIW" else f"{title} | PAPAYIW"
    links = "".join(f'<a href="{x}">{e(n)}</a>' for n, _, x in LINKS)
    out = f"""<!doctype html>
<html lang="{lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{e(full)}</title>
<meta name="description" content="{e(desc)}">
<meta name="robots" content="index, follow, max-image-preview:large">
<link rel="canonical" href="{canon}">
<link rel="alternate" hreflang="en" href="{SITE}/{path}">
<link rel="alternate" hreflang="th" href="{SITE}/th/{path}">
<link rel="alternate" hreflang="x-default" href="{SITE}/{path}">
<meta property="og:type" content="website">
<meta property="og:title" content="{e(full)}">
<meta property="og:description" content="{e(desc)}">
<meta property="og:url" content="{canon}">
<meta property="og:image" content="{SITE}/{image}">
<link rel="icon" href="{up}assets/favicon.webp" type="image/webp">
<link rel="apple-touch-icon" href="{up}assets/favicon.webp">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="{e(FONTS.format("" if lang == "en" else "&family=Noto+Sans+Thai:wght@400;500;700"))}">
<link rel="stylesheet" href="{up}assets/site.css">
</head>
<body>
<header class="top"><div class="wrap">
<a class="logo" href="{home}"><img src="{up}assets/papayiw-logo.png" alt="{u["home_alt"]}" width="130" height="28"></a>
<nav class="menu" aria-label="{u["sections"]}">{nav}<a class="out" href="{PLAT}">PlatPrompt →</a></nav>
<nav class="langs" aria-label="Language / ภาษา">{switch}</nav>
</div></header>
<main class="wrap">
{crumb}
{body}
</main>
<footer class="foot"><div class="wrap">
<span>PAPAYIW · {u["foot"]}</span>
<nav class="links" aria-label="{u["channels"]}">{links}</nav>
</div></footer>
</body>
</html>
"""
    out = out.replace(" ๆ", "\u00a0ๆ")            # keep the repeat mark on the same line as its word
    dst = ROOT / pre / path / "index.html"
    dst.parent.mkdir(parents=True, exist_ok=True)
    dst.write_text(out, encoding="utf-8", newline="\n")


def grid(sec, items, up, pre):
    """Cards for one section. Covers sit beside the English pages and are shared."""
    cards = "".join(f"""<a class="card" href="{up}{pre}{sec}/{slug}/">
<span class="thumb" style="aspect-ratio:16 / 10"><img src="{up}{sec}/{slug}/cover.webp" alt="" decoding="async"></span>
<span class="ser">{e(tag)}</span>
<h3>{e(title)}</h3>
<p>{digits(e(line))}</p>
<span class="by">{e(MODEL)}</span>
</a>""" for slug, title, tag, line, _ in items)
    return f'<div class="grid{ {2: " two", 5: " five"}.get(len(items), "") }">{cards}</div>'


def write_section(lang, sec):
    u = UI[lang]
    pre = "" if lang == "en" else "th/"
    sections, pieces = text(lang)
    num, name, tag, lead, unit, brief_label = sections[sec]
    items = pieces[sec]
    up = "../" * (pre + sec + "/").count("/")
    page(lang, f"{sec}/", name, lead, f"""<section class="head">
<div class="idx"><span class="n">{num}</span></div>
<div><span class="kick">{tag}</span><h1>{e(name)}</h1><p class="lead">{e(lead)}</p><p class="meta">{count(len(items), unit, lang)} · {u["made"]} {MODEL}</p>{u["note"]}</div>
</section>
{grid(sec, items, up, pre)}""", [(sec, name)])
    up += "../"
    for i, (slug, title, ptag, line, brief) in enumerate(items):
        nxt = items[(i + 1) % len(items)]
        live = f"{up}{sec}/{slug}/live/"
        page(lang, f"{sec}/{slug}/", title, line, f"""<section class="head">
<div class="idx"><span class="n">{i + 1:02d}</span><small>{tag}</small></div>
<div><span class="kick">{e(ptag)}</span><h1>{digits(e(title))}</h1><p class="lead">{e(line)}</p>
<dl class="facts"><div><dt>{u["model"]}</dt><dd>{MODEL}</dd></div><div><dt>{u["date"]}</dt><dd>{u["when"]}</dd></div></dl></div>
</section>
<div class="stage{'' if sec == 'bench' else ' tall'}"><iframe src="{live}" title="{e(title)}" allow="fullscreen; autoplay; geolocation" allowfullscreen></iframe></div>
<p class="actions"><a class="btn" href="{live}" target="_blank" rel="noopener">{u["full"]}</a> <a href="{code_url(sec, slug)}">{u["code"]}</a></p>
<section class="block brief"><h2>{brief_label}</h2><p>{digits(e(brief))}</p></section>
<a class="next" href="../{nxt[0]}/"><span class="kick">{u["nxt"]}</span><b>{e(nxt[1])}</b></a>""",
             [(sec, name), (slug, title)], f"{sec}/{slug}/cover.webp")


def code_url(sec, slug):
    """Apps have their own repositories; everything else is in this one."""
    if sec == "apps":
        return f"https://github.com/{ACCOUNT}/{ {'shiftnet': 'net-income-calculator'}.get(slug, slug) }"
    return f"{SOURCE}/{sec}/{slug}/live/index.html"


def write_home(lang):
    u = UI[lang]
    pre, up = ("", "") if lang == "en" else ("th/", "../")
    sections, pieces = text(lang)
    cats = "".join(f"""<a class="cat" href="{k}/"><span class="no">{v[0]}</span><span class="kick">{v[2]}</span>
<h3>{e(v[1])}</h3><p>{e(v[3])}</p><b>{count(len(pieces[k]), v[4], lang)} →</b></a>""" for k, v in sections.items())
    social = "".join(f'<a href="{x}"><small>{e(n)}</small>{e(v)}</a>' for n, v, x in LINKS)
    rows = "".join(f'<section class="block"><div class="rowhead"><h2>{e(sections[k][1])}</h2>'
                   f'<a href="{k}/">{u["all"]} →</a></div>{grid(k, pieces[k], up, pre)}</section>' for k in ("motion", "bench", "apps"))
    page(lang, "", "PAPAYIW", u["desc"], f"""<section class="hero">
<div class="copy">
<span class="kick dark">LEARN · TEST · BUILD</span>
<h1>{u["h1"]}</h1>
<p class="lead">{u["lead"]}</p>
<nav class="social" aria-label="{u["channels"]}">{social}</nav>
</div>
<img class="me" src="{up}assets/papayiw-profile.webp" alt="{u["me"]}" width="1080" height="1080">
</section>
<section class="cats">{cats}</section>
{rows}""")


def write_404():
    page("en", "__404/", "Page not found", "Page not found", """<section class="head">
<div class="idx"><span class="n">404</span></div>
<div><h1>Page not found</h1><p class="lead">Go to the <a href="/">home page</a> or pick a section above.<br><span lang="th">ไม่พบหน้านี้ กลับไปที่<a href="/th/">หน้าแรก</a></span></p></div>
</section>""")
    txt = (ROOT / "__404" / "index.html").read_text(encoding="utf-8").replace('="../', '="/').replace("__404/", "")
    txt = txt.replace('content="index, follow, max-image-preview:large"', 'content="noindex"')
    txt = re.sub(r'<link rel="(?:canonical|alternate)"[^>]*>\n', "", txt)
    (ROOT / "404.html").write_text(txt, encoding="utf-8", newline="\n")
    shutil.rmtree(ROOT / "__404")


def main():
    urls = [""]
    for sec, items in PIECES.items():
        for p in items:
            d = ROOT / sec / p[0]
            for need in (d / "live" / "index.html", d / "cover.webp"):
                if not need.exists():
                    print("MISSING", need.relative_to(ROOT).as_posix())
        urls += [f"{sec}/"] + [f"{sec}/{p[0]}/" for p in items]
        for lang in UI:
            write_section(lang, sec)
    for lang in UI:
        write_home(lang)
    write_404()
    (ROOT / "sitemap.xml").write_text(
        '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n'
        + "".join(f'<url><loc>{SITE}/{pre}{x}</loc><xhtml:link rel="alternate" hreflang="en" href="{SITE}/{x}"/>'
                  f'<xhtml:link rel="alternate" hreflang="th" href="{SITE}/th/{x}"/></url>\n' for x in urls for pre in ("", "th/"))
        + "</urlset>\n", encoding="utf-8", newline="\n")
    (ROOT / "robots.txt").write_text(f"User-agent: *\nAllow: /\nSitemap: {SITE}/sitemap.xml\n", encoding="utf-8", newline="\n")
    print("pages", len(urls) * 2, {k: len(v) for k, v in PIECES.items()})


if __name__ == "__main__":
    main()
