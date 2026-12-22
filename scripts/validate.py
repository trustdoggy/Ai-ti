#!/usr/bin/env python3
"""정적 산출물 + 브라우저 동작 검증. 결과를 validation_report.json 에 남긴다."""
from __future__ import annotations

import functools
import http.server
import json
import os
import re
import sys
import threading
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlparse, unquote

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
DATA = json.loads((ROOT / "data" / "site_data.json").read_text(encoding="utf-8"))

_extra_libs = ["/workspace/tools/root/usr/lib/x86_64-linux-gnu", "/workspace/tmp/syslibs/usr/lib/x86_64-linux-gnu"]
_existing = [d for d in _extra_libs if os.path.isdir(d)]
if _existing:
    os.environ["LD_LIBRARY_PATH"] = ":".join(_existing + ([os.environ["LD_LIBRARY_PATH"]] if os.environ.get("LD_LIBRARY_PATH") else []))

from playwright.sync_api import sync_playwright  # noqa: E402


class HeadParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.title = ""
        self.meta = {}
        self.links = []
        self._in_title = False
        self.h1 = 0
        self.html_lang = None

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "html":
            self.html_lang = a.get("lang")
        if tag == "title":
            self._in_title = True
        if tag == "meta":
            k = a.get("name") or a.get("property")
            if k:
                self.meta[k] = a.get("content", "")
        if tag == "link" and a.get("rel") in ("canonical", "icon", "stylesheet"):
            self.links.append((a.get("rel"), a.get("href", "")))
        if tag == "a" and "href" in a:
            self.links.append(("a", a["href"]))
        if tag == "h1":
            self.h1 += 1

    def handle_endtag(self, tag):
        if tag == "title":
            self._in_title = False

    def handle_data(self, data):
        if self._in_title:
            self.title += data


def static_checks():
    out = {"pages": 0, "problems": [], "titles": {}, "og_missing": [], "broken_links": [], "jsonld_bad": []}
    titles = {}
    canonicals = {}
    for f in sorted(SITE.rglob("*.html")):
        rel = f.relative_to(SITE).as_posix()
        txt = f.read_text(encoding="utf-8")
        p = HeadParser()
        p.feed(txt)
        out["pages"] += 1
        if rel != "404.html":
            if not p.title.strip():
                out["problems"].append(f"{rel}: no <title>")
            if not p.meta.get("description"):
                out["problems"].append(f"{rel}: no meta description")
            if not p.meta.get("og:image"):
                out["problems"].append(f"{rel}: no og:image")
            if not p.meta.get("og:title") or not p.meta.get("og:description"):
                out["problems"].append(f"{rel}: missing og title/desc")
            if p.h1 != 1:
                out["problems"].append(f"{rel}: h1 count {p.h1}")
            if p.html_lang != "ko":
                out["problems"].append(f"{rel}: html lang {p.html_lang}")
            if "noindex" in txt.lower():
                out["problems"].append(f"{rel}: contains noindex")
            t = p.title.strip()
            if t in titles:
                out["problems"].append(f"{rel}: duplicate title with {titles[t]}")
            titles[t] = rel
            can = [h for r, h in p.links if r == "canonical"]
            if not can:
                out["problems"].append(f"{rel}: no canonical")
            else:
                canonicals[rel] = can[0]
                if can[0] in canonicals.values() and list(canonicals.values()).count(can[0]) > 1:
                    pass
            og = p.meta.get("og:image", "")
            m = re.search(r"/og/([^/]+\.png)$", og)
            if m and not (SITE / "og" / m.group(1)).exists():
                out["og_missing"].append((rel, og))
        # internal links
        base_dir = f.parent
        for r, h in p.links:
            if r != "a":
                continue
            if not h or h.startswith(("http://", "https://", "mailto:", "#", "tel:")):
                continue
            target = unquote(h.split("#")[0].split("?")[0])
            if not target:
                continue
            cand = (base_dir / target).resolve()
            if target.endswith("/"):
                cand = cand / "index.html"
            if not cand.exists():
                out["broken_links"].append((rel, h))
        # json-ld
        for m in re.finditer(r'<script type="application/ld\+json">(.*?)</script>', txt, re.S):
            try:
                json.loads(m.group(1).replace("<\\/", "</"))
            except Exception as e:  # noqa: BLE001
                out["jsonld_bad"].append((rel, str(e)[:80]))
    # sitemap
    sm = (SITE / "sitemap.xml").read_text(encoding="utf-8")
    locs = re.findall(r"<loc>(.*?)</loc>", sm)
    out["sitemap_urls"] = len(locs)
    out["titles_count"] = len(titles)
    out["canonicals"] = len(canonicals)
    out["robots_ok"] = "Sitemap:" in (SITE / "robots.txt").read_text(encoding="utf-8")
    # key leak
    leaks = []
    for f in SITE.rglob("*"):
        if f.is_file() and f.suffix in (".html", ".js", ".css", ".json", ".txt", ".xml", ".svg"):
            if "grk_" in f.read_text(encoding="utf-8", errors="ignore"):
                leaks.append(str(f.relative_to(SITE)))
    out["key_leaks"] = leaks
    # unique h1/og image files count
    out["og_files"] = len(list((SITE / "og").glob("*.png")))
    return out


def browser_checks():
    res = {"errors": [], "checks": []}

    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 8791), functools.partial(Q, directory=str(SITE)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = "http://127.0.0.1:8791"

    def verdict(g, ram, sto, budget="all", ko=False, coop=False, q=""):
        if q and q.lower() not in g["name"].lower():
            return None
        s = g.get("steam") or {}
        if budget == "free" and not (g["steam_status"] == "steam" and s.get("price_known") and s.get("price_now") == 0):
            return None
        if budget in ("5000", "10000") and not (g["steam_status"] == "steam" and s.get("price_known") and s.get("price_now") is not None and s["price_now"] <= int(budget)):
            return None
        if ko and not (g["steam_status"] == "steam" and s.get("ko")):
            return None
        if coop and not (g["steam_status"] == "steam" and s.get("coop")):
            return None
        if g["steam_status"] != "steam":
            return "na"
        if s.get("ram_mb") is None and s.get("storage_mb") is None:
            return "unknown"
        if (s.get("ram_mb") is None or s["ram_mb"] <= ram * 1024) and (s.get("storage_mb") is None or s["storage_mb"] <= sto * 1024):
            return "pass"
        return "fail"

    def expect_summary(pg, ram, sto, budget="all", ko=False, coop=False, q=""):
        n = pass_n = 0
        for g in DATA["games"]:
            v = verdict(g, ram, sto, budget, ko, coop, q)
            if v is None:
                continue
            n += 1
            if v == "pass":
                pass_n += 1
        big = pg.inner_text("#sum-big")
        ok = (f"{pass_n}개" in big) and (f"조건에 맞는 {n}개 중" in big)
        res["checks"].append({"name": f"summary ram={ram} sto={sto} budget={budget} ko={ko} coop={coop} q={q}", "ok": ok, "expected": (pass_n, n), "got": big.replace("\n", " ")})
        return ok

    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx = b.new_context(viewport={"width": 1440, "height": 900}, locale="ko-KR")
        pg = ctx.new_page()
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))

        pg.goto(base + "/", wait_until="networkidle")
        pg.wait_for_timeout(300)
        expect_summary(pg, 8, 30)
        # fonts
        fonts_ok = pg.evaluate("document.fonts.check('16px \"Black Han Sans\"') && document.fonts.check('16px \"Plex KR\"')")
        res["checks"].append({"name": "fonts loaded", "ok": bool(fonts_ok), "got": fonts_ok})
        # interactions
        pg.click('[data-ram="4"]')
        expect_summary(pg, 4, 30)
        pg.click('[data-storage="10"]')
        expect_summary(pg, 4, 10)
        pg.click('[data-storage="30"]')
        pg.click('[data-budget="5000"]')
        expect_summary(pg, 4, 30, budget="5000")
        pg.click('[data-toggle="ko"]')
        expect_summary(pg, 4, 30, budget="5000", ko=True)
        pg.click('[data-toggle="coop"]')
        expect_summary(pg, 4, 30, budget="5000", ko=True, coop=True)
        pg.fill("#q", "zzzz")
        pg.wait_for_timeout(200)
        empty_vis = pg.is_visible("#verdict-empty")
        res["checks"].append({"name": "empty state visible for no-match search", "ok": bool(empty_vis), "got": empty_vis})
        pg.click('[data-suggest="clearq"], [data-suggest="all"]')
        pg.fill("#q", "")
        pg.click('[data-budget="all"]')
        pg.click('[data-toggle="ko"]')
        pg.click('[data-toggle="coop"]')
        pg.click('[data-ram="8"]')
        pg.wait_for_timeout(200)
        expect_summary(pg, 8, 30)
        # URL sync
        pg.click('[data-ram="16"]')
        pg.wait_for_timeout(100)
        url_has = "ram=16" in pg.url
        res["checks"].append({"name": "URL query sync", "ok": url_has, "got": pg.url})
        # sort select
        pg.select_option("#sort", "price")
        pg.wait_for_timeout(100)
        res["checks"].append({"name": "sort by price changes first item (free game first)", "ok": "브롤할라" in pg.inner_text("#game-list .game:not(.is-hidden) .name"), "got": pg.inner_text("#game-list .game:not(.is-hidden) .name")})
        # row-level stamp for Hollow Knight at 4GB is pass; at 4GB? HK min 4GB -> pass
        # reload with URL params
        pg.goto(base + "/?ram=4&storage=30&ko=1", wait_until="networkidle")
        pg.wait_for_timeout(200)
        expect_summary(pg, 4, 30, ko=True)
        res["checks"].append({"name": "URL params applied on load", "ok": pg.get_attribute('[data-ram="4"]', "aria-pressed") == "true" and pg.get_attribute('[data-toggle="ko"]', "aria-pressed") == "true", "got": (pg.get_attribute('[data-ram="4"]', "aria-pressed"), pg.get_attribute('[data-toggle="ko"]', "aria-pressed"))})

        # every page loads, has no page errors; check 404 response list
        pages = ["/", "/about/", "/c/content-gaming-pc/", "/spec/4gb/", "/spec/8gb/", "/spec/16gb/", "/q/" + DATA["meta"]["low_spec_slug"] + "/"]
        pages += ["/q/" + q["slug"] + "/" for q in DATA["questions"]]
        pages += ["/g/" + g["slug"] + "/" for g in DATA["games"]]
        bad = []
        pg.on("response", lambda r: bad.append((r.status, r.url)) if r.status >= 400 else None)
        for u in pages:
            pg.goto(base + u, wait_until="domcontentloaded")
            pg.wait_for_timeout(30)
        res["checks"].append({"name": f"all {len(pages)} pages load without HTTP>=400", "ok": len(bad) == 0, "got": bad[:10]})
        res["checks"].append({"name": "no page JS errors", "ok": len(errs) == 0, "got": errs[:5]})
        ctx.close()

        # mobile overflow check on key pages
        mctx = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, locale="ko-KR")
        mp = mctx.new_page()
        over = {}
        for u in ["/", "/about/", "/c/content-gaming-pc/", "/spec/4gb/", "/q/" + DATA["meta"]["low_spec_slug"] + "/", "/g/stardew-valley-2/", "/g/리그-오브-레전드/"]:
            mp.goto(base + u, wait_until="networkidle")
            over[u] = mp.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        res["checks"].append({"name": "mobile 390px no horizontal overflow", "ok": all(v <= 0 for v in over.values()), "got": over})
        mctx.close()
        b.close()
    srv.shutdown()
    return res


def main():
    st = static_checks()
    br = browser_checks()
    report = {"static": st, "browser": br,
              "all_ok": (not st["problems"] and not st["og_missing"] and not st["broken_links"] and not st["jsonld_bad"] and not st["key_leaks"]
                         and all(c["ok"] for c in br["checks"]))}
    (ROOT / "validation_report.json").write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps({"pages": st["pages"], "titles": st["titles_count"], "canonicals": st["canonicals"], "sitemap": st["sitemap_urls"], "og": st["og_files"],
                      "problems": st["problems"][:5], "broken": st["broken_links"][:5], "jsonld_bad": st["jsonld_bad"][:3], "leaks": st["key_leaks"],
                      "browser_failed": [c for c in br["checks"] if not c["ok"]][:5], "all_ok": report["all_ok"]}, ensure_ascii=False, indent=1))
    return 0 if report["all_ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
