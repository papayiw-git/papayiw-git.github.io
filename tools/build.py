"""Build the PAPAYIW portfolio site.

Usage: python tools/build.py <papayiw dir> <ai-bench dir> <openwebx-out dir>

Writes into the repository root:
  /                         hub
  /bench/, /bench/<slug>/   AI benchmark pieces, each playable in a sandboxed frame
  /motion/, /motion/<slug>/ three.js scroll websites made with openwebx
  /apps/, /apps/<name>/     mini apps with their GitHub repos
"""
import html
import json
import re
import shutil
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = Path(sys.argv[1]).resolve()
BENCH = Path(sys.argv[2]).resolve()
OWX = Path(sys.argv[3]).resolve()
SOCIAL = SRC / "social-assets"
PROJECTS = SRC / "projects"
BRAND = SRC / "brand-assets" / "papayiw"
SITE = "https://papayiw-git.github.io"
GH = "https://github.com/papayiw-git"
FAV32 = "https://papayiw.com/wp-content/uploads/2026/07/papayiw-favicon-ascii-60x60.webp"
FAV192 = "https://papayiw.com/wp-content/uploads/2026/07/papayiw-favicon-ascii.webp"
FONTS = ("https://fonts.googleapis.com/css2?family=Google+Sans:wght@400;500;700"
         "&family=Google+Sans+Code:wght@400;500;700&family=Noto+Sans+Thai:wght@400;500;700&display=swap")

CATS = {
    "bench": ("01", "งานทดสอบ AI", "BENCHMARK", "โจทย์เดียวกันส่งให้โมเดล AI แล้วเปิดเล่นผลงานจริงในเบราว์เซอร์"),
    "motion": ("02", "เว็บ Motion 3D", "MOTION", "เว็บเล่าเรื่องด้วย Three.js เลื่อนแล้วฉาก 3 มิติขยับตาม"),
    "apps": ("03", "แอปและเครื่องมือ", "APPS", "เว็บแอปต้นแบบ เปิดโค้ดให้โหลดไปใช้และพัฒนาต่อได้ฟรี"),
}

e = html.escape


def plain(s):
    s = re.sub(r"\[\[(.*?)\]\]", r"\1", s or "")
    s = s.replace("**", "")
    return re.sub(r"\s+", " ", s).strip()


def marked(s):
    """Escape text and turn [[x]] into the acid highlighter swipe."""
    s = e(re.sub(r"\s+", " ", (s or "").replace("**", "")).strip())
    return re.sub(r"\[\[(.*?)\]\]", r'<mark>\1</mark>', s)


def digits(s):
    """Wrap digit runs so zeros render slashed in Google Sans Code."""
    return re.sub(r"(?<![\w#&])(\d[\d,.:%]*)", r'<span class="n">\1</span>', s)


def webp(src, dst, width=None, q=82):
    dst.parent.mkdir(parents=True, exist_ok=True)
    if dst.exists() and dst.stat().st_mtime >= src.stat().st_mtime:
        return
    im = Image.open(src)
    im = im.convert("RGBA" if im.mode in ("RGBA", "LA", "P") else "RGB")
    if width and im.width > width:
        im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
    im.save(dst, "WEBP", quality=q, method=6)


def copy(src, dst):
    dst.parent.mkdir(parents=True, exist_ok=True)
    if not dst.exists() or dst.stat().st_size != src.stat().st_size:
        shutil.copy2(src, dst)


def page(path, title, desc, body, crumbs=(), og_image=None, depth=0):
    up = "../" * depth
    canon = SITE + "/" + path
    nav = "".join(
        f'<a href="{up}{k}/"{" aria-current=page" if crumbs and crumbs[0][0] == k else ""}>{e(v[1])}</a>'
        for k, v in CATS.items())
    crumb = ""
    if crumbs:
        parts = [f'<a href="{up}">หน้าแรก</a>']
        for i, (href, label) in enumerate(crumbs):
            last = i == len(crumbs) - 1
            parts.append(f"<span>{e(label)}</span>" if last else f'<a href="{up}{href}/">{e(label)}</a>')
        crumb = '<nav class="crumb" aria-label="ตำแหน่งในเว็บ">' + '<i>/</i>'.join(parts) + "</nav>"
    og = f'<meta property="og:image" content="{SITE}/{og_image}">' if og_image else ""
    full = title if title == "PAPAYIW" else f"{title} | PAPAYIW"
    out = f"""<!doctype html>
<html lang="th">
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
{og}
<link rel="icon" href="{FAV32}" sizes="32x32">
<link rel="icon" href="{FAV192}" sizes="192x192">
<link rel="apple-touch-icon" href="{FAV192}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="{FONTS}">
<link rel="stylesheet" href="{up}assets/site.css">
</head>
<body>
<header class="top"><div class="wrap">
<a class="logo" href="{up}"><img src="{up}assets/papayiw-logo.png" alt="PAPAYIW" width="130" height="28"></a>
<nav class="menu" aria-label="หมวดงาน">{nav}</nav>
</div></header>
<main class="wrap">
{crumb}
{body}
</main>
<footer class="foot"><div class="wrap">
<span>PAPAYIW · เรียนรู้ ทดลอง สร้างจริง</span>
<a href="{GH}">github.com/papayiw-git</a>
</div></footer>
</body>
</html>
"""
    dst = ROOT / path / "index.html" if path else ROOT / "index.html"
    dst.parent.mkdir(parents=True, exist_ok=True)
    dst.write_text(out, encoding="utf-8", newline="\n")


def head(num, kicker, title_html, lead=""):
    return f"""<section class="head">
<div class="idx"><span class="n">{num}</span></div>
<div><span class="kick">{e(kicker)}</span><h1>{title_html}</h1>{f'<p class="lead">{lead}</p>' if lead else ''}</div>
</section>"""


# ---------------------------------------------------------------- bench
BENCH_ITEMS = [
    # (suite, item, run path under runs/, file, slug)
    ("v0", "L02", "v0/google/gemini-4-argon/legacy-2026-10/L02/th/1", "02_tourbillon_watch.html", "tourbillon-watch-svg"),
    ("v0", "L03", "v0/google/gemini-4-argon/legacy-2026-10/L03/th/1", "03_solar_system_3d.html", "solar-system-threejs-shader"),
    ("v0", "L04", "v0/google/gemini-4-argon/legacy-2026-10/L04/th/1", "04_web_synthesizer.html", "web-audio-synth-sequencer"),
    ("v0", "L05", "v0/google/gemini-4-argon/legacy-2026-10/L05/th/1", "05_pathfinding_dashboard.html", "astar-dijkstra-explainer"),
    ("v0", "L06", "v0/google/gemini-4-argon/legacy-2026-10/L06/th/1", "06_timeline_editor.html", "timeline-animation-editor"),
    ("v0", "L07", "v0/google/gemini-4-argon/legacy-2026-10/L07/th/1", "07_cvrptw_result.html", "vehicle-routing-cvrptw"),
    ("v0", "L10", "v0/google/gemini-4-argon/legacy-2026-10/L10/th/1", "10_ultimate_cyberpunk_sandbox.html", "cyberpunk-physics-audio-sandbox"),
    ("v0", "L11", "v0/google/gemini-4-argon/legacy-2026-10/L11/th/1", "11_3d_rocket_launch.html", "rocket-launch-3d"),
    ("v0", "L12", "v0/google/gemini-4-argon/legacy-2026-10/L12/th/1", "12_3d_house_architect.html", "house-architect-3d"),
    ("v0", "L13", "v0/google/gemini-4-argon/legacy-2026-10/L13/th/1", "13_3d_product_design.html", "product-design-3d"),
    ("v1", "E01", "v1/anthropic/claude-opus-5-5/20261015-1815-high-claude-code-a83c/E01/th/2", "output.html", "v8-engine-cutaway"),
    ("v1", "C04", "v1/anthropic/claude-opus-5-5/20261015-1815-high-claude-code-a83c/C04/th/2", "output.svg", "pelican-riding-bicycle-svg"),
]
TRACKS = {"2d": "2D / SVG", "3d": "3D / THREE.JS", "audio": "AUDIO", "teach": "EXPLAINER",
          "app": "APP", "code": "ALGORITHM", "engineering": "ENGINEERING"}
HEADMETA = ('<link rel="icon" href="' + FAV32 + '" sizes="32x32">'
            '<meta name="robots" content="noindex">')


def brand_html(src, dst):
    """Copy an HTML page, swapping its favicon for PAPAYIW's and keeping it out of search."""
    t = src.read_text(encoding="utf-8")
    t = re.sub(r'<link[^>]+rel="(?:shortcut )?icon"[^>]*>', "", t)
    t = re.sub(r"<head([^>]*)>", lambda m: f"<head{m.group(1)}>\n{HEADMETA}", t, count=1)
    dst.parent.mkdir(parents=True, exist_ok=True)
    dst.write_text(t, encoding="utf-8", newline="\n")


def prompt_summary(path):
    lines = path.read_text(encoding="utf-8").splitlines()
    paras, cur = [], []
    for ln in lines[1:]:
        if ln.startswith("#"):
            if cur:
                paras.append(" ".join(cur)); cur = []
            continue
        if ln.strip():
            cur.append(ln.strip())
        elif cur:
            paras.append(" ".join(cur)); cur = []
    if cur:
        paras.append(" ".join(cur))
    s = paras[0] if paras else ""
    return re.sub(r"\*\*|`", "", s)


def build_bench(bench_root):
    runs, suite = bench_root / "runs", bench_root / "suite"
    meta = {}
    for v in ("v0", "v1"):
        for it in json.loads((suite / v / "suite.json").read_text(encoding="utf-8"))["items"]:
            meta[(v, it["id"])] = it
    out = []
    for v, iid, rp, fname, slug in BENCH_ITEMS:
        it = meta[(v, iid)]
        run = json.loads((runs / rp / "run.json").read_text(encoding="utf-8"))
        src = runs / rp / "files" / fname
        dst = ROOT / "bench" / slug / "live"
        ext = src.suffix
        live = "index.html" if ext == ".html" else "pelican.svg"
        if ext == ".html":
            brand_html(src, dst / live)
        else:
            copy(src, dst / live)
        shot = runs / rp / "shot.png"
        if shot.exists():
            webp(shot, ROOT / "bench" / slug / "cover.webp", 960, 80)
        title = re.sub(r"\s*\(.*?\)\s*$", "", it["title_th"]).strip()
        label = run.get("model_label", run["model"]).split(" (")[0]
        out.append(dict(slug=slug, id=iid, suite=v, title=title, title_en=it["title_en"],
                        track=TRACKS.get(it["track"], it["track"].upper()), model=label,
                        model_note="ชื่อโมเดลอ่านจากหัวไฟล์ ยังไม่ได้ยืนยัน" if "ยังไม่ยืนยัน" in run.get("model_label", "") else "",
                        summary=prompt_summary(suite / v / iid / "prompt.th.md"), live=live,
                        date="ต.ค. 2026"))
    return out


def card_thumb(href, img, kicker, title, sub, ratio="16 / 10"):
    return f"""<a class="card" href="{href}">
<span class="thumb" style="aspect-ratio:{ratio}"><img src="{img}" alt="" loading="lazy"></span>
<span class="ser">{e(kicker)}</span>
<h3>{e(title)}</h3>
<p>{digits(e(sub))}</p>
</a>"""


def card_bench(b, up=""):
    return card_thumb(f"{up}bench/{b['slug']}/", f"{up}bench/{b['slug']}/cover.webp", b["track"], b["title"],
                      f"{b['title_en']} · {b['model']}")


def player_frame(src, title, tall=False):
    return f"""<div class="stage{' tall' if tall else ''}">
<iframe src="{src}" title="{e(title)}" loading="lazy" allow="fullscreen; autoplay" allowfullscreen
 sandbox="allow-scripts allow-same-origin allow-pointer-lock allow-popups allow-forms allow-downloads"></iframe>
</div>"""


def write_bench(items):
    num, name, kick, lead = CATS["bench"]
    body = head(num, kick, e(name), e(lead) + f' · <span class="n">{len(items)}</span> ชิ้น')
    body += '<div class="grid">' + "".join(card_bench(b, "../") for b in items) + "</div>"
    page("bench", name, lead, body, [("bench", name)], depth=1)
    for i, b in enumerate(items):
        nxt = items[(i + 1) % len(items)]
        note = f'<p class="meta">{e(b["model_note"])}</p>' if b["model_note"] else ""
        body = f"""<section class="head">
<div class="idx"><span class="n">{b['id']}</span><small>BENCHMARK {b['suite'].upper()}</small></div>
<div><span class="kick">{e(b['track'])}</span><h1>{e(b['title'])}</h1>
<p class="lead">{e(b['title_en'])}</p>
<dl class="facts"><div><dt>โมเดล</dt><dd>{e(b['model'])}</dd></div><div><dt>รอบทดสอบ</dt><dd>{e(b['date'])}</dd></div><div><dt>รหัสโจทย์</dt><dd class="n">{b['id']}</dd></div></dl>
{note}</div>
</section>
{player_frame('live/' + b['live'], b['title'])}
<p class="actions"><a class="btn" href="live/{b['live']}" target="_blank" rel="noopener">เปิดเต็มจอ</a></p>
<section class="block brief"><h2><span class="kick">PROMPT</span> โจทย์ที่ให้โมเดลทำ</h2><p>{digits(e(b['summary']))}</p></section>
<a class="next" href="../{nxt['slug']}/"><span class="kick">ชิ้นถัดไป</span><b>{e(nxt['title'])}</b></a>"""
        page(f"bench/{b['slug']}", b["title"], b["summary"][:150], body,
             [("bench", name), (b["slug"], b["title"])], og_image=f"bench/{b['slug']}/cover.webp", depth=2)


# ---------------------------------------------------------------- motion
MOTION = [("sun-the-way-out", "sun-the-way-out", "ดาราศาสตร์"),
          ("lamphu-hing-hoi-one-light", "hing-hoi-watch", "แบรนด์สมมติ")]


def build_motion(owx_out):
    out = []
    for folder, slug, tag in MOTION:
        src = owx_out / folder
        dst = ROOT / "motion" / slug / "live"
        for p in src.rglob("*"):
            rel = p.relative_to(src)
            if p.is_dir() or rel.parts[0] in ("_openwebx",) or rel.name in ("serve.py", "README.md", "artifact.html", "present.html"):
                continue
            if rel.as_posix() == "index.html":
                brand_html(p, dst / "index.html")
            else:
                copy(p, dst / rel)
        c = json.loads((src / "_openwebx" / "content.json").read_text(encoding="utf-8"))
        brief = (src / "_openwebx" / "brief.json")
        concept = ""
        if brief.exists():
            bj = json.loads(brief.read_text(encoding="utf-8"))
            concept = bj.get("concept", {}).get("name", "") if isinstance(bj.get("concept"), dict) else str(bj.get("concept", ""))
        out.append(dict(slug=slug, title=c.get("h1") or c["title"], desc=c.get("description", ""), tag=tag, concept=concept))
    return out


def card_motion(m, up=""):
    return card_thumb(f"{up}motion/{m['slug']}/", f"{up}motion/{m['slug']}/cover.webp", f"THREE.JS · {m['tag']}",
                      m["title"], m["desc"][:110] + ("…" if len(m["desc"]) > 110 else ""))


def write_motion(items):
    num, name, kick, lead = CATS["motion"]
    body = head(num, kick, e(name), e(lead) + f' · <span class="n">{len(items)}</span> เว็บ')
    body += '<div class="grid">' + "".join(card_motion(m, "../") for m in items) + "</div>"
    page("motion", name, lead, body, [("motion", name)], depth=1)
    for m in items:
        body = f"""<section class="head">
<div class="idx"><span class="n">3D</span><small>MOTION WEB</small></div>
<div><span class="kick">THREE.JS · {e(m['tag'])}</span><h1>{e(m['title'])}</h1>
<p class="lead">{digits(e(m['desc']))}</p>
{f'<p class="meta">แนวคิด: {e(m["concept"])}</p>' if m['concept'] else ''}</div>
</section>
{player_frame('live/', m['title'], tall=True)}
<p class="actions"><a class="btn" href="live/" target="_blank" rel="noopener">เปิดเต็มจอ</a> <span class="meta">เลื่อนลงเพื่อดูเรื่องราว</span></p>"""
        page(f"motion/{m['slug']}", m["title"], m["desc"][:150] or m["title"], body,
             [("motion", name), (m["slug"], m["title"])], og_image=f"motion/{m['slug']}/cover.webp", depth=2)


# ---------------------------------------------------------------- apps
def build_apps():
    apps = []
    for d in sorted(SOCIAL.glob("[0-9][0-9][0-9]-*")):
        num, repo = d.name[:3], d.name[4:]
        imgs = sorted(d.glob(f"{d.name}-[0-9][0-9]-*-th-1x1.png"))
        if not imgs:
            continue
        readme = PROJECTS / repo / "README.th.md"
        title, desc = repo, ""
        if readme.exists():
            lines = readme.read_text(encoding="utf-8").splitlines()
            title = lines[0].lstrip("# ").strip()
            for ln in lines[1:]:
                s = ln.strip()
                if s and not s.startswith(("[", "#", ">", "!", "|", "Repository", "Release")):
                    desc = s
                    break
        cap = next(iter(sorted(d.glob("*caption.md"))), None)
        if cap:
            m = re.match(r"#\s*PROJECT\s+\d+:\s*(.+?)(?:\s+-\s+|\s+(?=เว็บแอป))(.+)", cap.read_text(encoding="utf-8").splitlines()[0])
            if m:
                title, tagline = m.group(1).strip(), m.group(2).strip()
                desc = tagline
        out = ROOT / "apps" / repo
        shots = []
        for p in imgs:
            n = p.name[len(d.name) + 1:len(d.name) + 3]
            label = p.name[len(d.name) + 4:-len("-th-1x1.png")].replace("-", " ")
            webp(p, out / f"{n}.webp", 1080)
            shots.append((n, label))
        webp(imgs[0], out / "cover-sm.webp", 540, 78)
        apps.append(dict(repo=repo, num=num, title=title, desc=desc, shots=shots))
    apps.reverse()
    return apps


def card_app(a, up=""):
    return f"""<a class="card" href="{up}apps/{a['repo']}/">
<img src="{up}apps/{a['repo']}/cover-sm.webp" alt="" loading="lazy" width="540" height="540">
<span class="ser">PROJECT {a['num']}</span>
<h3>{e(a['title'])}</h3>
<p>{digits(e(a['desc'][:110]))}{'…' if len(a['desc']) > 110 else ''}</p>
</a>"""


def write_apps(apps):
    num, name, kick, lead = CATS["apps"]
    body = head(num, kick, e(name), e(lead) + f' · <span class="n">{len(apps)}</span> แอป')
    body += '<div class="grid">' + "".join(card_app(a, "../") for a in apps) + "</div>"
    page("apps", name, lead, body, [("apps", name)], depth=1)
    for a in apps:
        shots = "".join(
            f'<figure class="slide"><span class="fig">FIG. {n}</span><img src="{n}.webp" alt="{e(a["title"])}: {e(lbl)}" '
            f'loading="{"eager" if k == 0 else "lazy"}" width="1080" height="1080"></figure>'
            for k, (n, lbl) in enumerate(a["shots"]))
        body = f"""<section class="head">
<div class="idx"><span class="n">{a['num']}</span><small>PROJECT</small></div>
<div><span class="kick">APP</span><h1>{e(a['title'])}</h1><p class="lead">{digits(e(a['desc']))}</p>
<p class="actions"><a class="btn" href="{GH}/{a['repo']}">ดูโค้ดและดาวน์โหลด</a> <span class="code">github.com/papayiw-git/{a['repo']}</span></p></div>
</section>
<div class="shots">{shots}</div>"""
        page(f"apps/{a['repo']}", a["title"], a["desc"][:150] or a["title"], body,
             [("apps", name), (a["repo"], a["title"])], og_image=f"apps/{a['repo']}/01.webp", depth=2)


# ---------------------------------------------------------------- hub
def write_hub(bench, motion, apps):
    counts = {"bench": len(bench), "motion": len(motion), "apps": len(apps)}
    units = {"bench": "ชิ้น", "motion": "เว็บ", "apps": "แอป"}
    cats = "".join(
        f"""<a class="cat" href="{k}/"><span class="no">{v[0]}</span><span class="kick">{v[2]}</span>
<h3>{e(v[1])}</h3><p>{e(v[3])}</p><b><span class="n">{counts[k]}</span> {units[k]} →</b></a>"""
        for k, v in CATS.items())

    def row(k, cards):
        return (f'<section class="block"><div class="rowhead"><h2><span class="kick">{CATS[k][2]}</span> {e(CATS[k][1])}</h2>'
                f'<a href="{k}/">ดูทั้งหมด →</a></div><div class="grid">{cards}</div></section>')

    body = f"""<section class="hero">
<div class="copy">
<span class="kick dark">LEARN · TEST · BUILD</span>
<h1>ย่อยเรื่องลึกของ AI, SEO และ Web Tech<br>เปลี่ยนเรื่องซับซ้อน ให้เป็น <mark>สิ่งที่ใช้ได้จริง</mark></h1>
<p class="lead">รวมงานของ PAPAYIW: ทดสอบโมเดล AI ด้วยโจทย์จริง เว็บ 3D ที่เล่าเรื่องด้วยภาพเคลื่อนไหว และเว็บแอปที่เปิดโค้ดให้ใช้ฟรี</p>
</div>
<img class="me" src="assets/papayiw-profile.webp" alt="ภาพวาด PAPAYIW สวมหมวกแก๊ป ถือกาแฟ" width="1080" height="1080">
</section>
<section class="cats">{cats}</section>
{row("bench", "".join(card_bench(b) for b in bench[:8]))}
{row("motion", "".join(card_motion(m) for m in motion))}
{row("apps", "".join(card_app(a) for a in apps[:4]))}"""
    page("", "PAPAYIW", "รวมงานของ PAPAYIW: ทดสอบโมเดล AI ด้วยโจทย์จริง เว็บ Motion 3D และเว็บแอปโอเพนซอร์ส",
         body, og_image="assets/papayiw-cover.webp")


def write_404():
    body = head("404", "NOT FOUND", "ไม่พบหน้านี้", 'ลองกลับไปที่ <a href="/">หน้าแรก</a> หรือเลือกหมวดด้านบน')
    page("__404", "ไม่พบหน้านี้", "ไม่พบหน้านี้", body)
    src = ROOT / "__404" / "index.html"
    txt = src.read_text(encoding="utf-8").replace('href="assets/', 'href="/assets/').replace('src="assets/', 'src="/assets/')
    txt = re.sub(r'href="(bench|motion|apps)/"', r'href="/\1/"', txt).replace('<a class="logo" href="">', '<a class="logo" href="/">')
    txt = txt.replace("<head>", '<head>\n<meta name="robots" content="noindex">', 1)
    (ROOT / "404.html").write_text(txt, encoding="utf-8", newline="\n")
    shutil.rmtree(ROOT / "__404")


def shots(bench, motion, base="http://127.0.0.1:8765"):
    """Screenshot pages without a cover using headless Chrome (needs the local server running)."""
    import subprocess, tempfile
    chrome = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
    jobs = [(f"bench/{b['slug']}/live/{b['live']}", ROOT / "bench" / b["slug"] / "cover.webp") for b in bench]
    jobs += [(f"motion/{m['slug']}/live/", ROOT / "motion" / m["slug"] / "cover.webp") for m in motion]
    for url, dst in jobs:
        if dst.exists():
            continue
        tmp = Path(tempfile.mkdtemp()) / "shot.png"
        subprocess.run([chrome, "--headless=new", "--hide-scrollbars", "--use-angle=swiftshader",
                        "--enable-unsafe-swiftshader", "--window-size=1280,800", "--virtual-time-budget=9000",
                        f"--screenshot={tmp}", f"{base}/{url}"], timeout=120, capture_output=True)
        if tmp.exists():
            webp(tmp, dst, 960, 80)
            print("shot", url)
        else:
            print("NO SHOT", url)


def main():
    a = ROOT / "assets"
    copy(BRAND / "papayiw-logo.png", a / "papayiw-logo.png")
    copy(BRAND / "papayiw-logo-white.png", a / "papayiw-logo-white.png")
    webp(BRAND / "papayiw-profile-swiss.png", a / "papayiw-profile.webp", 900)
    webp(BRAND / "papayiw-cover-swiss.png", a / "papayiw-cover.webp", 1640)
    bench = build_bench(BENCH)
    motion = build_motion(OWX)
    apps = build_apps()
    if "--shots" in sys.argv:
        shots(bench, motion)
    write_bench(bench)
    write_motion(motion)
    write_apps(apps)
    write_hub(bench, motion, apps)
    write_404()
    urls = [""] + [k + "/" for k in CATS] + [f"bench/{b['slug']}/" for b in bench] + \
        [f"motion/{m['slug']}/" for m in motion] + [f"apps/{x['repo']}/" for x in apps]
    (ROOT / "sitemap.xml").write_text(
        '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        + "".join(f"<url><loc>{SITE}/{u}</loc></url>\n" for u in urls) + "</urlset>\n", encoding="utf-8", newline="\n")
    (ROOT / "robots.txt").write_text(f"User-agent: *\nAllow: /\nSitemap: {SITE}/sitemap.xml\n", encoding="utf-8", newline="\n")
    print(f"bench={len(bench)} motion={len(motion)} apps={len(apps)} pages={len(urls)}")


if __name__ == "__main__":
    main()
