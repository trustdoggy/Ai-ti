#!/usr/bin/env python3
"""site_data.json → 정적 사이트(site/) 생성.

- 홈: 내 노트북 사양으로 거르는 검진기 (서버 렌더 기본값 + 클라이언트 필터)
- /q/<slug>/: PC 게임 질문 7개 (AI 6곳 답변 원문 포함)
- /c/content-gaming-pc/: PC 게임 카테고리 순위
- /g/<slug>/: 저사양 질문에 나온 52개 게임 검진표
- /spec/4gb | 8gb | 16gb/: 사양별 결과 페이지
- /about/: 방법·출처·갱신 구조
- og/*.png: 페이지별 공유 그림 (1200×630)
"""
from __future__ import annotations

import html
import json
import os
import re
import shutil
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
SITE = ROOT / "site"
OG_DIR = SITE / "og"
FONT_DIR = ROOT / "scripts" / "fonts"

SITE_URL = os.environ.get("SITE_URL", "https://trustdoggy.github.io/Ai-ti/genrank-lowspec").rstrip("/")
SITE_NAME = "저사양 게임 검진소"

sys.path.insert(0, str(Path(__file__).resolve().parent))
from derive_data import fmt_mb  # noqa: E402

D = json.loads((DATA / "site_data.json").read_text(encoding="utf-8"))
META = D["meta"]
GAMES = D["games"]
BY_SLUG = {g["slug"]: g for g in GAMES}
Q_BY_SLUG = {q["slug"]: q for q in D["questions"]}
FACTS = D["facts"]
CAT = D["category"]
LOW = META["low_spec_slug"]
WEEK = META["week_start"]
EDITION = META["edition"]
METH = META["methodology_version"]
# "2026-12-20" -> "2026년 12월 20일"
_y, _m, _d = map(int, WEEK.split("-"))
WEEK_KO = f"{_y}년 {_m}월 {_d}일"
WEEK_SHORT = f"{_y}.{_m}.{_d}"
FETCHED = (META.get("fetched_at") or "")[:16]
STEAM_FETCHED = (META.get("steam_fetched_at") or "")[:16]
PANEL = META["panel"]
PANEL_N = len(PANEL)

# 스팀 조회 시점 (YYYY-MM-DD)
_steam_date = (META.get("steam_fetched_at") or "")[:10]
_sy, _sm, _sd = map(int, _steam_date.split("-")) if _steam_date else (_y, _m, _d)
STEAM_DATE_KO = f"{_sy}년 {_sm}월 {_sd}일"


def esc(s) -> str:
    return html.escape("" if s is None else str(s), quote=True)


def fmt_won(n) -> str:
    if n is None:
        return "가격 정보 없음"
    if n == 0:
        return "무료"
    return f"₩{int(n):,}"


def fmt_int(n) -> str:
    return f"{int(n):,}"


def verdict_for(g: dict, ram_gb: int, storage_gb: int) -> dict:
    """derive_data.verdict 과 같은 규칙 (클라이언트 JS 와도 같은 규칙)."""
    if g["steam_status"] != "steam" or not g.get("steam"):
        if g["steam_status"] == "other_platform":
            return {"code": "na", "cls": "na", "label": "스팀 밖", "detail": g.get("platform") or "스팀 상점 밖 게임"}
        if g["steam_status"] == "series":
            return {"code": "na", "cls": "na", "label": "시리즈", "detail": "대표작 특정 불가"}
        return {"code": "na", "cls": "na", "label": "확인 불가", "detail": g.get("steam_note") or "스팀 정보 없음"}
    s = g["steam"]
    r, st = s.get("ram_mb"), s.get("storage_mb")
    if r is None and st is None:
        return {"code": "unknown", "cls": "unknown", "label": "사양 미표기", "detail": "스팀에 최소 사양이 적혀 있지 않음"}
    ram_ok = r is None or r <= ram_gb * 1024
    st_ok = st is None or st <= storage_gb * 1024
    if ram_ok and st_ok:
        return {"code": "pass", "cls": "pass", "label": "합격", "detail": "최소 사양 충족 (메모리·저장 공간 기준)"}
    if not ram_ok and not st_ok:
        return {"code": "fail", "cls": "fail", "label": "부적합", "detail": "메모리·저장 공간 모두 부족"}
    if not ram_ok:
        return {"code": "fail", "cls": "fail", "label": "메모리 부족", "detail": f"최소 메모리 {s.get('ram_text')} 필요"}
    return {"code": "fail", "cls": "fail", "label": "저장 공간 부족", "detail": f"최소 저장 공간 {s.get('storage_text')} 필요"}


def summary_counts(ram_gb: int, storage_gb: int, budget: str = "all", ko=False, coop=False) -> dict:
    shown = pass_n = fail_n = na_n = unk_n = deal_n = 0
    deal_sum = 0
    for g in GAMES:
        if budget == "free" and not (g["steam_status"] == "steam" and g["steam"] and g["steam"].get("price_known") and g["steam"].get("price_now") == 0):
            continue
        if budget in ("5000", "10000"):
            lim = int(budget)
            if not (g["steam_status"] == "steam" and g["steam"] and g["steam"].get("price_known") and g["steam"].get("price_now") is not None and g["steam"]["price_now"] <= lim):
                continue
        if ko and not (g["steam_status"] == "steam" and g["steam"] and g["steam"].get("ko")):
            continue
        if coop and not (g["steam_status"] == "steam" and g["steam"] and g["steam"].get("coop")):
            continue
        shown += 1
        v = verdict_for(g, ram_gb, storage_gb)
        if v["code"] == "pass":
            pass_n += 1
            if g["steam"] and (g["steam"].get("discount_percent") or 0) > 0 and g["steam"].get("price_now") is not None:
                deal_n += 1
                deal_sum += g["steam"]["price_now"]
        elif v["code"] == "fail":
            fail_n += 1
        elif v["code"] == "unknown":
            unk_n += 1
        else:
            na_n += 1
    return {"shown": shown, "pass": pass_n, "fail": fail_n, "na": na_n, "unknown": unk_n, "deal_n": deal_n, "deal_sum": deal_sum}


# ---------------------------------------------------------------- OG images (Pillow)
def make_og_images() -> None:
    from PIL import Image, ImageDraw, ImageFont

    OG_DIR.mkdir(parents=True, exist_ok=True)
    PAPER = (242, 237, 220)
    INK = (18, 20, 14)
    LIME = (200, 245, 63)
    ORANGE = (255, 91, 31)
    RED = (213, 43, 30)
    WHITE = (255, 252, 242)

    black = str(FONT_DIR / "BlackHanSans-Regular.ttf")
    plex_b = str(FONT_DIR / "IBMPlexSansKR-SemiBold.ttf")
    plex_r = str(FONT_DIR / "IBMPlexSansKR-Regular.ttf")
    mono = str(FONT_DIR / "SpaceMono-Bold.ttf")

    def F(path, size):
        return ImageFont.truetype(path, size)

    def wrap(draw, text, font, max_w):
        lines = []
        for para in text.split("\n"):
            cur = ""
            for ch in para:
                if draw.textlength(cur + ch, font=font) <= max_w or not cur:
                    cur += ch
                else:
                    lines.append(cur)
                    cur = ch
            lines.append(cur)
        return lines

    def stamp(img, xy, text, bg, fg=INK, angle=-7, size=46, pad=(18, 12)):
        f = F(black, size)
        tmp = Image.new("RGBA", (10, 10), (0, 0, 0, 0))
        td = ImageDraw.Draw(tmp)
        bb = td.textbbox((0, 0), text, font=f)
        w = bb[2] - bb[0] + pad[0] * 2 + 8
        h = bb[3] - bb[1] + pad[1] * 2 + 8
        layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        d = ImageDraw.Draw(layer)
        d.rectangle([3, 3, w - 4, h - 4], fill=bg, outline=INK, width=5)
        d.text((pad[0] + 1, pad[1] - bb[1] + 2), text, font=f, fill=fg)
        layer = layer.rotate(angle, expand=True, resample=Image.BICUBIC)
        img.paste(layer, xy, layer)

    def base(title, sub, badge=None, badge_color=LIME, badge_fg=INK, tag="GENRANK.COM \u00b7 2026-52"):
        img = Image.new("RGB", (1200, 630), PAPER)
        d = ImageDraw.Draw(img)
        # top band
        d.rectangle([0, 0, 1200, 98], fill=INK)
        # logo square with pixel cross
        d.rectangle([44, 24, 44 + 50, 24 + 50], fill=LIME)
        d.rectangle([57, 45, 81, 53], fill=INK)
        d.rectangle([65, 37, 73, 61], fill=INK)
        d.text((112, 21), "저사양 게임 검진소", font=F(black, 40), fill=PAPER)
        tw = d.textlength(tag, font=F(mono, 20))
        d.text((1200 - 44 - tw, 40), tag, font=F(mono, 20), fill=LIME)
        # bottom band
        d.rectangle([0, 584, 1200, 630], fill=LIME)
        foot = "AI 6곳의 '저사양' 추천 52개 \u00d7 스팀 최소 사양 \u00b7 한국어 \u00b7 가격   |   데이터 출처: GenRank.com   |   스팀 조회 " + STEAM_DATE_KO
        d.text((44, 596), foot, font=F(plex_b, 17), fill=INK)

        # title (auto size)
        max_w = 1200 - 88 - (300 if badge else 0)
        size = 76
        while size > 40:
            f = F(black, size)
            lines = wrap(d, title, f, max_w)
            lh = int(size * 1.12)
            if len(lines) * lh <= 300:
                break
            size -= 4
        f = F(black, size)
        lines = wrap(d, title, f, max_w)
        y = 142 if len(lines) <= 2 else 128
        for ln in lines[:3]:
            d.text((44, y), ln, font=f, fill=INK)
            y += int(size * 1.12)
        # underline mark
        if sub:
            sf = F(plex_b, 27)
            slines = wrap(d, sub, sf, 1200 - 88 - (300 if badge else 0))[:3]
            yy = y + 30
            for ln in slines:
                d.text((46, yy), ln, font=sf, fill=(58, 61, 48))
                yy += 38
        if badge:
            stamp(img, (1200 - 330, 360), badge, badge_color, badge_fg, angle=-7, size=52)
        return img

    # home
    base(
        "AI가 '저사양'이라 한 게임,\n내 노트북에서 돌아갈까",
        "GenRank.com AI 6곳 추천 52개 \u00d7 스팀 최소 사양·한국어·가격\n내 사양을 고르면 바로 검진 결과가 나옵니다",
        badge="52개 검진", badge_color=LIME,
    ).save(OG_DIR / "home.png", optimize=True)

    # questions
    for q in D["questions"]:
        sub = f"AI {PANEL_N}곳 \u00b7 최근 4주 24회 응답 \u00b7 {WEEK_SHORT} 측정 \u00b7 방법론 v{METH}"
        if q["is_main"]:
            sub = f"AI 추천 {q['total_entities']}개 게임 \u00b7 스팀 최소 사양 대조 \u00b7 {WEEK_SHORT} 측정"
        base(q["text"], sub, badge=("질문" if not q["is_main"] else "검진 질문"), badge_color=(ORANGE if q["is_main"] else LIME)).save(
            OG_DIR / f"q-{q['slug']}.png", optimize=True)

    # category
    base("PC 게임", f"GenRank.com 카테고리 \u00b7 브랜드 {fmt_int(CAT.get('brands') or 0)}개 \u00b7 질문 {CAT.get('questions')}개 \u00b7 {WEEK_SHORT} 측정",
         badge="PC 게임", badge_color=LIME).save(OG_DIR / "category.png", optimize=True)

    # games
    for g in GAMES:
        s = g.get("steam") or {}
        if g["steam_status"] == "steam" and s:
            v = verdict_for(g, 8, 50)
            sub = (f"4주 {g['trials']}회 중 {g['mentions']}회 언급 \u00b7 AI {PANEL_N}곳 중 {g['models_mentions']}곳\n"
                   f"최소 메모리 {s.get('ram_text')} \u00b7 저장 {s.get('storage_text')} \u00b7 한국어 {'지원' if s.get('ko') else '미지원'} \u00b7 {fmt_won(s.get('price_now'))}")
            badge = v["label"]
            col = LIME if v["code"] == "pass" else (RED if v["code"] == "fail" else PAPER)
            fg = INK if v["code"] == "pass" else (WHITE if v["code"] == "fail" else (58, 61, 48))
        else:
            sub = f"4주 {g['trials']}회 중 {g['mentions']}회 언급 \u00b7 AI {PANEL_N}곳 중 {g['models_mentions']}곳\n스팀 상점 밖 게임 또는 대표작 특정 불가"
            badge = "스팀 밖" if g["steam_status"] == "other_platform" else ("시리즈" if g["steam_status"] == "series" else "확인 불가")
            col, fg = PAPER, (58, 61, 48)
        base(g["name"], sub, badge=badge, badge_color=col, badge_fg=fg).save(
            OG_DIR / f"g-{g['slug']}.png", optimize=True)

    # spec pages
    for p in D["presets"]:
        base(f"{p['ram_gb']}GB 노트북에서 돌아가는\nAI 추천 게임",
             f"스팀 최소 사양 기준 \u00b7 메모리 {p['ram_gb']}GB \u00b7 저장 공간 {p['storage_gb']}GB",
             badge="합격 목록", badge_color=LIME).save(OG_DIR / f"spec-{p['id']}.png", optimize=True)

    base("방법과 출처", "GenRank.com API v2 \u00b7 스팀 상점 공개 정보 \u00b7 키는 서버/빌드에만", badge="ABOUT", badge_color=LIME).save(
        OG_DIR / "about.png", optimize=True)


# ---------------------------------------------------------------- layout
def page_path(url_path: str) -> Path:
    p = (SITE / "index.html") if url_path == "/" else (SITE / url_path.strip("/") / "index.html")
    p.parent.mkdir(parents=True, exist_ok=True)
    return p


def prefix_for(url_path: str) -> str:
    if url_path == "/":
        return ""
    depth = len([p for p in url_path.strip("/").split("/") if p])
    return "../" * depth


def url_of(url_path: str) -> str:
    return SITE_URL + url_path


NAV = [
    ("홈 검진기", "/"),
    ("저사양 질문", f"/q/{LOW}/"),
    ("PC 게임", "/c/content-gaming-pc/"),
    ("방법·출처", "/about/"),
]


def layout(title: str, desc: str, url_path: str, og: str, body: str, *, jsonld: list | None = None,
           body_class: str = "", extra_script: str = "", prefix_override: str | None = None) -> str:
    p = prefix_override if prefix_override is not None else prefix_for(url_path)
    canon = url_of(url_path)
    og_url = url_of("/og/" + og)
    nav_parts = []
    for t, u in NAV:
        cur = ' aria-current="page"' if u == url_path else ""
        href = (p + "index.html") if u == "/" else (p + u.lstrip("/"))
        nav_parts.append(f'<a href="{href}"{cur}>{esc(t)}</a>')
    nav_links = "".join(nav_parts)
    stale = ""
    if META.get("stale"):
        stale = ('<div class="notice" role="status">이번 주 자동 갱신에 실패해 지난 측정 스냅샷을 보여 주고 있습니다. '
                 f'마지막 성공 갱신: {esc(META.get("fetched_at") or "알 수 없음")}</div>')
    jl = ""
    if jsonld:
        jl = '<script type="application/ld+json">' + json.dumps(jsonld, ensure_ascii=False).replace("</", "<\\/") + "</script>"
    return f"""<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{esc(title)}</title>
<meta name="description" content="{esc(desc)}">
<link rel="canonical" href="{esc(canon)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="{esc(SITE_NAME)}">
<meta property="og:locale" content="ko_KR">
<meta property="og:title" content="{esc(title)}">
<meta property="og:description" content="{esc(desc)}">
<meta property="og:url" content="{esc(canon)}">
<meta property="og:image" content="{esc(og_url)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="{esc(title)}">
<meta name="twitter:description" content="{esc(desc)}">
<meta name="twitter:image" content="{esc(og_url)}">
<meta name="theme-color" content="#12140E">
<link rel="icon" href="{p}favicon.svg" type="image/svg+xml">
<link rel="preload" href="{p}assets/fonts/BlackHanSans-Regular.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="{p}assets/style.css">
{jl}
</head>
<body class="{body_class}">
<a class="skip" href="#main">본문 바로가기</a>
<header class="masthead">
  <div class="inner">
    <a class="brand" href="{p}index.html" aria-label="저사양 게임 검진소 홈">
      <svg class="logo" viewBox="0 0 36 36" aria-hidden="true"><rect x="2" y="4" width="32" height="21" fill="#C8F53F" stroke="#F2EDDC" stroke-width="3"/><rect x="15" y="25" width="6" height="4" fill="#F2EDDC"/><rect x="9" y="29" width="18" height="3" fill="#F2EDDC"/><path d="M18 8.5v12M12 14.5h12" stroke="#12140E" stroke-width="3"/></svg>
      <span class="word"><span class="name">저사양 게임 검진소</span><span class="en">LOW-SPEC GAME CLINIC</span></span>
    </a>
    <span class="edition">2026-52 · {esc(WEEK_SHORT)} 측정</span>
    <nav aria-label="주요 메뉴">{nav_links}</nav>
  </div>
</header>
<div class="ticker" aria-hidden="true"><span>AI 6곳이 '저사양'이라 한 게임 52개</span><span class="sep">/</span><span>스팀 최소 사양 · 한국어 · 가격 대조</span><span class="sep">/</span><span>에디션 {esc(EDITION)} · {esc(WEEK_KO)} 측정 · 방법론 v{esc(METH)}</span></div>
{stale}
{body}
<footer>
  <div class="inner">
    <div>
      <h2>저사양 게임 검진소</h2>
      <p>GenRank.com에 쌓인 AI 6곳의 답변에서 "저사양 노트북에서도 돌아가는 게임"으로 추천된 게임을, 스팀 상점의 실제 최소 사양·가격과 대조해 보여 주는 정적 웹 도구입니다.</p>
      <p class="fine">데이터 출처: GenRank.com (API v2 · 방법론 v{esc(METH)} · {esc(EDITION)}주 · {esc(WEEK_SHORT)} 측정) · 스팀 상점 정보 {esc(STEAM_DATE_KO)} 조회<br>GenRank.com과 Valve Corporation은 이 서비스와 무관합니다. AI 추천 순위는 품질·판매 순위가 아닙니다. 가격은 변동될 수 있습니다.</p>
    </div>
    <div>
      <p class="links"><a href="{p}index.html">검진기</a> <a href="{p}q/{LOW}/index.html">저사양 질문</a> <a href="{p}c/content-gaming-pc/index.html">PC 게임 순위</a> <a href="{p}about/index.html">방법과 출처</a></p>
      <p class="links"><a href="https://www.genrank.com/ko-kr/q/{LOW}" target="_blank" rel="noopener">GenRank.com 원문 질문 ↗</a> <a href="https://www.genrank.com/ko-kr/c/content-gaming-pc" target="_blank" rel="noopener">GenRank.com PC 게임 ↗</a></p>
      <p class="fine">© 2026 저사양 게임 검진소 · 공모전 개발 트랙 출품작 · 개인정보 수집 없음</p>
    </div>
  </div>
</footer>
{extra_script}
</body>
</html>
"""


def crumbs(items: list[tuple[str, str | None]], p: str) -> str:
    out = []
    for label, href in items:
        if href:
            out.append(f'<a href="{p}{href.lstrip("/")}">{esc(label)}</a>')
        else:
            out.append(f'<span>{esc(label)}</span>')
    return '<p class="crumbs">' + '<span>/</span>'.join(out) + "</p>"


def game_row(g: dict, state: dict, p: str) -> str:
    """홈 결과 목록의 한 줄 (서버 렌더 기본 상태)."""
    v = verdict_for(g, state["ram_gb"], state["storage_gb"])
    s = g.get("steam") or {}
    tags = []
    if g["steam_status"] == "steam" and s:
        tags.append(f'<span class="tag lime">RAM {esc(s.get("ram_text") or "?")}</span>')
        tags.append(f'<span class="tag">저장 {esc(s.get("storage_text") or "미표기")}</span>')
        tags.append(f'<span class="tag {"lime" if s.get("ko") else "off"}">{"한국어 지원" if s.get("ko") else "한국어 미지원"}</span>')
        if s.get("coop"):
            tags.append('<span class="tag">협동</span>')
        if (s.get("discount_percent") or 0) > 0:
            tags.append(f'<span class="tag orange">−{int(s["discount_percent"])}%</span>')
    else:
        lbl = {"other_platform": "스팀 밖", "series": "시리즈", "unmapped": "스팀 확인 불가"}.get(g["steam_status"], "확인 불가")
        tags.append(f'<span class="tag dash">{esc(lbl)}</span>')
        if g.get("platform"):
            tags.append(f'<span class="tag dash">{esc(g["platform"])}</span>')
    money = ""
    if g["steam_status"] == "steam" and s:
        if s.get("price_known") and s.get("price_now") is not None:
            if s.get("price_now") == 0:
                money = '<span class="price">무료</span>'
            else:
                money = f'<span class="price">{esc(fmt_won(s.get("price_now")))}</span>'
                if s.get("discount_percent") and s.get("price_initial") is not None:
                    money += f'<span class="was">{esc(fmt_won(s.get("price_initial")))}</span>'
                    money += f'<span class="disc">−{int(s["discount_percent"])}%</span>'
        else:
            money = '<span class="price">가격 미표시</span>'
    else:
        money = '<span class="price">—</span>'

    cat_rank = f' · PC 게임 {g["category_rank"]}위' if g.get("category_rank") else ""
    links = [f'<a href="{p}g/{g["slug"]}/index.html">검진표 →</a>']
    if g["steam_status"] == "steam" and s and s.get("store_url"):
        links.insert(0, f'<a href="{esc(s["store_url"])}" target="_blank" rel="noopener nofollow">스팀 상점 ↗</a>')
    return f"""<article class="game" id="g-{esc(g['slug'])}" data-slug="{esc(g['slug'])}">
  <div class="rank" aria-hidden="true">{g['mention_order']:02d}</div>
  <div class="body">
    <h3 class="name"><a href="{p}g/{g['slug']}/index.html">{esc(g['name'])}</a></h3>
    <p class="meta"><b>{g['trials']}회 중 {g['mentions']}회 언급</b> · AI {PANEL_N}곳 중 {g['models_mentions']}곳{cat_rank}</p>
    <div class="specs">{''.join(tags)}</div>
  </div>
  <div class="side">
    <div class="money">{money}</div>
    <span class="stamp {v['cls']}">{esc(v['label'])}</span>
    <p class="vd">{esc(v['detail'])}</p>
    <div class="links">{' '.join(links)}</div>
  </div>
</article>"""


# ---------------------------------------------------------------- home
def build_home() -> None:
    st = D["default"]
    cnt = summary_counts(st["ram_gb"], st["storage_gb"])
    # findings
    steam_n = FACTS["steam_confirmed"]
    fails4 = [g for g in GAMES if verdict_for(g, 4, 30)["code"] == "fail"]
    fails4_names = " · ".join(g["name"] for g in fails4)
    fails8 = [g for g in GAMES if verdict_for(g, 8, 30)["code"] == "fail"]
    fails8_txt = (", ".join(f'{g["name"]} · {g["steam"].get("storage_text")}' for g in fails8) if fails8 else "없습니다")
    ko_missing = [g["name"] for g in GAMES if g["steam_status"] == "steam" and g["steam"] and not g["steam"].get("ko")]
    disc_n = FACTS["discount_count"]
    over4_n = FACTS["ram_4plus"]

    findings = f"""
<section class="section" aria-labelledby="findings-h">
  <div class="section-head"><h2 id="findings-h">이번 주 검진에서 나온 것</h2><span class="side">에디션 {esc(EDITION)} · {esc(WEEK_SHORT)} 측정</span></div>
  <div class="finding">
    <div class="num display">39</div>
    <div><h3>AI가 '저사양'으로 꼽은 52개 중, 스팀에서 사양까지 확인된 건 39개</h3>
      <p>나머지 13개는 라이엇·배틀넷·자체 런처에서 받는 게임(4개), '시리즈' 이름(6개), 스팀에서 대표작을 특정할 수 없는 이름(3개)이라 판정을 보류했습니다. <a href="{prefix_for('/')}q/{LOW}/index.html">질문 페이지에서 52개 전체 보기 →</a></p></div>
  </div>
  <div class="finding">
    <div class="num display"><em>{len(fails4)}</em></div>
    <div><h3>4GB 노트북에서는 {len(fails4)}개가 최소 사양을 통과하지 못한다</h3>
      <p>{esc(fails4_names)}. 스팀 상점 최소 사양 기준이며, 같은 저장 공간 30GB 조건에서 8GB 노트북에서도 걸리는 게임은 {len(fails8)}개({esc(fails8_txt)})입니다.</p></div>
  </div>
  <div class="finding">
    <div class="num display"><em>{len(ko_missing)}</em></div>
    <div><h3>스팀에서 확인된 39개 중 {len(ko_missing)}개는 한국어를 공식 지원하지 않는다</h3>
      <p>{esc(' · '.join(ko_missing[:6]))} 등. AI는 "저사양"이라고만 말하고 한국어 지원 여부는 알려 주지 않았습니다. 검진기에서 <span class="hl">한국어 지원만</span>을 켜면 걸러집니다.</p></div>
  </div>
  <div class="finding">
    <div class="num display"><em>{disc_n}</em></div>
    <div><h3>확인된 39개 중 {disc_n}개가 할인 중 — 8GB·저장 30GB 노트북 통과 게임만 사면 {esc(fmt_won(cnt['deal_sum']))} ({cnt['deal_n']}개)</h3>
      <p>스팀 상점 {esc(STEAM_DATE_KO)} 조회 기준입니다. 할인은 끝나면 바뀌고, 가격은 매주 자동으로 다시 읽습니다. 4GB 이상 메모리를 요구하는 게임은 {over4_n}개.</p></div>
  </div>
</section>"""

    questions_links = "".join(
        f'<li><a href="{prefix_for("/")}q/{esc(q["slug"])}/index.html">{esc(q["text"])}</a> '
        f'<span class="small">— {q["total_entities"]}개 게임</span></li>'
        for q in sorted(D["questions"], key=lambda x: (not x["is_main"], x["slug"]))
    )

    faq = [
        ("이 게임들은 정말 저사양 노트북에서 돌아가나요?",
         "스팀 상점 페이지의 '최소 사양'에 적힌 메모리와 저장 공간을 기준으로 판정했습니다. 그래픽 카드 최소 사양은 게임별 검진표에 원문으로 적어 두었으니 함께 확인하세요. 내장 그래픽 노트북은 특히 그래픽 항목을 봐야 합니다."),
        ("가격은 언제 기준인가요?",
         f"스팀 상점 {STEAM_DATE_KO} 조회 기준이며 할인은 바뀔 수 있습니다. 가격과 최소 사양은 주 1회 자동으로 다시 읽습니다."),
        ("AI 6곳은 어디인가요?",
         f"GenRank.com의 한국어 지수 측정 패널 {PANEL_N}곳입니다: " + ", ".join(f"{m['name']} ({round(m['weight']*100)}%)" for m in PANEL) + "."),
    ]
    faq_html = "\n".join(
        f'<details class="answer"><summary><span class="who">{esc(qq)}</span></summary><div class="body"><p>{esc(aa)}</p></div></details>'
        for qq, aa in faq)

    data_js = {
        "default": D["default"],
        "games": [{
            "slug": g["slug"], "order": g["mention_order"], "name": g["name"],
            "status": g["steam_status"], "platform": g.get("platform"),
            "ko": bool((g.get("steam") or {}).get("ko")), "coop": bool((g.get("steam") or {}).get("coop")),
            "price": (g.get("steam") or {}).get("price_now"), "price_initial": (g.get("steam") or {}).get("price_initial"),
            "discount": (g.get("steam") or {}).get("discount_percent") or 0,
            "price_known": bool((g.get("steam") or {}).get("price_known")),
            "ram_mb": (g.get("steam") or {}).get("ram_mb"), "storage_mb": (g.get("steam") or {}).get("storage_mb"),
            "ram_text": (g.get("steam") or {}).get("ram_text"), "storage_text": (g.get("steam") or {}).get("storage_text"),
        } for g in GAMES],
    }
    data_json = json.dumps(data_js, ensure_ascii=False).replace("</", "<\\/")

    rows = "\n".join(game_row(g, st, "") for g in GAMES)

    body = f"""
<main id="main">
  <div class="notice" id="js-error" role="alert" hidden></div>
  <section class="hero">
    <p class="eyebrow">GENRANK.COM 공모전 개발 트랙 · 정적 웹 도구</p>
    <h1>AI가 <span class="mark">'저사양'</span>이라 한 게임,<br>내 노트북에서 돌아갈까</h1>
    <p class="lede">GenRank.com에 쌓인 <b>AI {PANEL_N}곳</b>의 최근 4주 답변에서 <b>"저사양 노트북에서도 돌아가는 게임"</b>으로 꼽힌 52개를 모았습니다. 스팀 상점의 <b>실제 최소 사양·한국어 지원·가격</b>과 하나씩 대조해, 내 노트북에서 진짜 돌아가는 게임만 남깁니다.</p>
    <p class="src">에디션 {esc(EDITION)} · {esc(WEEK_KO)} 측정 · 방법론 v{esc(METH)} · 스팀 상점 {esc(STEAM_DATE_KO)} 조회</p>
  </section>

  <section class="spec" aria-labelledby="spec-h">
    <div class="panel">
      <div class="panel-head"><span id="spec-h"><b>검진 항목</b> · 내 노트북 사양을 고르세요</span><span>01 / 04</span></div>
      <div class="fields">
        <div class="field">
          <span class="lab">1. 메모리 (RAM)</span>
          <div class="chips" role="group" aria-label="메모리 선택">
            <button type="button" class="chip" data-ram="4" aria-pressed="false">4GB</button>
            <button type="button" class="chip" data-ram="8" aria-pressed="true">8GB</button>
            <button type="button" class="chip" data-ram="16" aria-pressed="false">16GB</button>
          </div>
          <p class="hint">윈도우: 작업 관리자 → 성능 → 메모리</p>
        </div>
        <div class="field">
          <span class="lab">2. 저장 공간 여유</span>
          <div class="chips" role="group" aria-label="저장 공간 선택">
            <button type="button" class="chip" data-storage="10" aria-pressed="false">10GB</button>
            <button type="button" class="chip" data-storage="30" aria-pressed="true">30GB</button>
            <button type="button" class="chip" data-storage="100" aria-pressed="false">100GB</button>
          </div>
          <p class="hint">게임을 새로 받을 수 있는 여유 공간</p>
        </div>
        <div class="field">
          <span class="lab">3. 예산</span>
          <div class="chips" role="group" aria-label="예산 선택">
            <button type="button" class="chip" data-budget="all" aria-pressed="true">전체</button>
            <button type="button" class="chip" data-budget="free" aria-pressed="false">무료</button>
            <button type="button" class="chip" data-budget="5000" aria-pressed="false">₩5,000 이하</button>
            <button type="button" class="chip" data-budget="10000" aria-pressed="false">₩10,000 이하</button>
          </div>
          <p class="hint">스팀 현재가 기준 (세일 가격 포함)</p>
        </div>
        <div class="field">
          <span class="lab">4. 조건</span>
          <div class="chips" role="group" aria-label="추가 조건">
            <button type="button" class="chip toggle" data-toggle="ko" aria-pressed="false">한국어 지원만</button>
            <button type="button" class="chip toggle" data-toggle="coop" aria-pressed="false">같이 할 수 있는 게임만</button>
          </div>
          <p class="hint">판정은 스팀 최소 사양의 메모리·저장 공간 기준</p>
        </div>
      </div>
    </div>
  </section>

  <section class="summary" aria-labelledby="sum-h">
    <div class="summary-card">
      <p class="k" id="sum-h">검진 결과 · {esc(st['ram_gb'])}GB · 저장 {esc(st['storage_gb'])}GB</p>
      <p class="big" id="sum-big" aria-live="polite">{st['ram_gb']}GB · 저장 {st['storage_gb']}GB 노트북에서 돌아가는 게임 <b>{cnt['pass']}개</b><span class="u"> / 조건에 맞는 {cnt['shown']}개 중</span></p>
      <p class="sub" id="sum-sub">부적합 {cnt['fail']}개 · 스팀 밖·확인 불가 {cnt['na']}개 · 사양 미표기 {cnt['unknown']}개 · <b>지금 할인 중인 통과 게임 {cnt['deal_n']}개 (합계 {esc(fmt_won(cnt['deal_sum']))})</b></p>
      <div class="bars" id="sum-bars" aria-hidden="true">
        <i style="width:{cnt['pass']/max(1,cnt['shown'])*100:.1f}%"></i>
        <i class="f" style="width:{cnt['fail']/max(1,cnt['shown'])*100:.1f}%"></i>
        <i class="n" style="width:{cnt['na']/max(1,cnt['shown'])*100:.1f}%"></i>
        <i class="u" style="width:{cnt['unknown']/max(1,cnt['shown'])*100:.1f}%"></i>
      </div>
      <p class="legend" aria-hidden="true"><span><i></i>합격 <b id="lg-pass">{cnt['pass']}</b></span><span class="f"><i></i>부적합 <b id="lg-fail">{cnt['fail']}</b></span><span class="n"><i></i>스팀 밖·확인 불가 <b id="lg-na">{cnt['na']}</b></span><span class="u"><i></i>사양 미표기 <b id="lg-unknown">{cnt['unknown']}</b></span></p>
      <div class="empty" id="verdict-empty" hidden>
        <strong>조건에 맞는 게임이 없습니다.</strong>
        예산을 늘리거나 조건을 풀어 보세요.
        <div class="chips">
          <button type="button" class="chip" data-suggest="all">예산 전체로</button>
          <button type="button" class="chip" data-suggest="big">16GB · 100GB로</button>
          <button type="button" class="chip" data-suggest="noko">한국어 조건 끄기</button>
          <button type="button" class="chip" data-suggest="nocoop">협동 조건 끄기</button>
          <button type="button" class="chip" data-suggest="clearq">검색어 지우기</button>
        </div>
      </div>
    </div>
  </section>

  <section class="results" aria-labelledby="res-h">
    <div class="section-head"><h2 id="res-h">이번 주 검진표</h2><span class="side">GenRank.com {esc(EDITION)}주 · AI {PANEL_N}곳 · 4주 24회 응답</span></div>
    <div class="results-bar">
      <span class="count" id="shown-count">전체 {len(GAMES)}개 중 {cnt['shown']}개 표시</span>
      <label class="sort">찾기 <input id="q" type="search" placeholder="게임 이름" aria-label="게임 이름으로 찾기" autocomplete="off" maxlength="40"></label>
      <label class="sort">정렬
        <select id="sort" aria-label="정렬">
          <option value="rank">AI 추천(언급) 순</option>
          <option value="price">가격 낮은 순</option>
          <option value="ram">필요 메모리 적은 순</option>
        </select>
      </label>
    </div>
    <div id="game-list">
{rows}
    </div>
    <p class="small" style="margin-top:14px">※ 판정은 스팀 상점 '최소 사양'의 메모리·저장 공간만 비교한 1차 검진입니다. 그래픽 카드·CPU는 각 게임 검진표의 스팀 최소 사양 원문을 확인하세요. AI 추천 순위는 품질·판매 순위가 아니며, 스팀과 이 서비스는 무관합니다.</p>
  </section>

{findings}

  <section class="section" aria-labelledby="q-h">
    <div class="section-head"><h2 id="q-h">PC 게임 질문 7개</h2><span class="side">GenRank.com · {esc(EDITION)}주</span></div>
    <p class="lead">저사양 질문 하나만 검진했지만, GenRank.com에는 PC 게임 질문이 7개 있습니다. 질문마다 AI 6곳의 답변 원문과 가장 많이 꺼낸 게임을 따로 정리했습니다.</p>
    <ul style="margin:12px 0 0;padding-left:1.2em">{questions_links}</ul>
    <p style="margin-top:14px"><a class="btn small ghost" href="{prefix_for('/')}c/content-gaming-pc/index.html">PC 게임 카테고리 순위 보기 →</a></p>
  </section>

  <section class="section" aria-labelledby="faq-h">
    <div class="section-head"><h2 id="faq-h">자주 묻는 질문</h2></div>
    <div class="faq">
{faq_html}
    </div>
    <p class="small" style="margin-top:12px">데이터 출처: GenRank.com · 스팀 상점 공개 정보 · <a href="{prefix_for('/')}about/index.html">방법과 갱신 구조 전체 보기</a></p>
  </section>
</main>
<script id="clinic-data" type="application/json">{data_json}</script>
<script src="assets/app.js" defer></script>"""

    faq_ld = {
        "@context": "https://schema.org", "@type": "FAQPage",
        "mainEntity": [{"@type": "Question", "name": qq, "acceptedAnswer": {"@type": "Answer", "text": aa}} for qq, aa in faq],
    }
    webapp_ld = {
        "@context": "https://schema.org", "@type": "WebApplication", "name": SITE_NAME,
        "url": url_of("/"), "applicationCategory": "GameApplication", "operatingSystem": "Any (web)",
        "description": "GenRank.com AI 6곳의 '저사양 노트북에서도 돌아가는 게임' 추천을 스팀 최소 사양·가격과 대조하는 검진기",
        "inLanguage": "ko", "offers": {"@type": "Offer", "price": "0", "priceCurrency": "KRW"},
    }
    title = "저사양 게임 검진소 — AI가 '저사양'이라 한 게임, 내 노트북에서 돌아갈까 | GenRank.com"
    desc = f"GenRank.com AI 6곳이 '저사양 노트북에서도 돌아가는 게임'으로 꼽은 52개를 스팀 최소 사양·한국어·가격과 대조한 검진기. 내 노트북 메모리·저장 공간을 고르면 돌아가는 게임만 남습니다. ({EDITION}주 · {WEEK_SHORT} 측정)"
    page_path("/").write_text(layout(title, desc, "/", "home.png", body, jsonld=[webapp_ld, faq_ld], body_class="page-home"), encoding="utf-8")


# ---------------------------------------------------------------- question pages
def build_questions() -> None:
    p_for = lambda slug: prefix_for(f"/q/{slug}/")
    for q in D["questions"]:
        slug = q["slug"]
        p = p_for(slug)
        main = q["is_main"]
        rows = []
        for i, t in enumerate(q["top"], 1):
            g = BY_SLUG.get(t["slug"])
            name_url = f'{p}g/{t["slug"]}/index.html' if t["in_lowspec"] else t["genrank_url"]
            ext = "" if t["in_lowspec"] else ' target="_blank" rel="noopener"'
            cols = ""
            if main and g:
                s = g.get("steam") or {}
                if g["steam_status"] == "steam" and s:
                    v4 = verdict_for(g, 4, 30)
                    v8 = verdict_for(g, 8, 50)
                    cls4 = "fail" if v4["code"] == "fail" else ("unknown" if v4["code"] == "unknown" else "pass")
                    cls8 = "fail" if v8["code"] == "fail" else ("unknown" if v8["code"] == "unknown" else "pass")
                    cols = (f'<td class="num">{esc(s.get("ram_text") or "미표기")}</td>'
                            f'<td><span class="tag {"orange" if cls4 == "fail" else "off" if cls4 == "unknown" else "lime"}">{esc(v4["label"])}</span></td>'
                            f'<td><span class="tag {"orange" if cls8 == "fail" else "off" if cls8 == "unknown" else "lime"}">{esc(v8["label"])}</span></td>')
                else:
                    cols = ('<td class="num">—</td><td><span class="tag dash">확인 불가</span></td><td><span class="tag dash">확인 불가</span></td>')
            elif main:
                cols = '<td class="num">—</td><td>—</td><td>—</td>'
            rows.append(
                f'<tr><td class="num">{t["mention_order"]}</td>'
                f'<td class="nm"><a href="{esc(name_url)}"{ext}>{esc(t["name"])}</a></td>'
                f'<td class="num">{t["mentions"]}/{t["trials"]}</td>'
                f'<td class="num">{t["models_mentions"]}/{PANEL_N}</td>{cols}</tr>'
            )
        extra_head = ('<th class="num">스팀 최소 메모리</th><th>4GB 판정</th><th>8GB 판정</th>' if main else "")
        table = (f'<div class="table-wrap"><table class="data"><thead><tr>'
                 f'<th class="num">언급 순</th><th>게임</th><th class="num">4주 24회 중 언급</th><th class="num">AI {PANEL_N}곳 중</th>{extra_head}'
                 f'</tr></thead><tbody>{"".join(rows)}</tbody></table></div>')

        answers = "\n".join(
            f'<details class="answer"><summary><span class="who">{esc(r["model_name"])}</span>'
            f'<span class="w">가중치 {round((r["weight"] or 0) * 100)}% · {" · ".join(esc(c) for c in r["cited"][:4]) if r["cited"] else "인용 출처 없음"}</span></summary>'
            f'<div class="body"><p class="cites">GenRank.com에 저장된 {esc((r["measured_at"] or "")[:10])} 측정 답변 원문입니다.</p>'
            f'<pre class="txt">{esc(r["text"])}</pre></div></details>'
            for r in q["responses"]
        )

        if main:
            intro = f"""
<p class="sub">GenRank.com의 이 질문에 AI {PANEL_N}곳이 최근 4주 동안 답한 24개 응답에서, 게임 이름이 나온 횟수를 세었습니다. 그 게임을 스팀 상점에서 찾아 <b>최소 사양(메모리·저장 공간)</b>, <b>한국어 지원</b>, <b>현재 가격</b>을 대조한 것이 <a href="{p}index.html">홈 검진기</a>입니다.</p>
<p class="meta">에디션 {esc(EDITION)} · {esc(WEEK_KO)} 측정 · 방법론 v{esc(METH)} · <a href="{esc(q['genrank_url'])}" target="_blank" rel="noopener">GenRank.com 질문 페이지 ↗</a></p>
"""
            stats = f"""
<div class="rules" style="margin-top:18px">
  <div class="rule"><span class="n">01</span><h3>AI가 꺼낸 게임 {q['total_entities']}개</h3><p>4주 24회 응답에서 한 번이라도 이름이 나온 게임 전부. 상위 1~5위는 <span class="hl">AI {PANEL_N}곳 모두</span>가 언급했습니다.</p></div>
  <div class="rule"><span class="n">02</span><h3>스팀에서 확인 {FACTS['steam_confirmed']}개</h3><p>스팀 상점에서 단일 앱으로 확인된 게임. 스팀 밖(4개)·시리즈 이름(6개)·확인 불가(3개)는 판정하지 않았습니다.</p></div>
  <div class="rule"><span class="n">03</span><h3>4GB 노트북 통과 {FACTS['pass']['4gb']}개</h3><p>메모리 4GB·저장 공간 30GB 기준. 부적합 {FACTS['fail_ram']['4gb'] + FACTS['fail_both']['4gb']}개는 최소 6~8GB 메모리나 45GB 저장 공간을 요구합니다.</p></div>
</div>
<p style="margin-top:16px"><a class="btn" href="{p}index.html">홈 검진기에서 내 사양으로 거르기 →</a> <a class="btn ghost" href="{p}c/content-gaming-pc/index.html">PC 게임 카테고리 순위</a></p>"""
        else:
            in_low = sum(1 for t in q["top"] if t["in_lowspec"])
            intro = f"""
<p class="sub">GenRank.com의 PC 게임 질문 중 하나입니다. AI {PANEL_N}곳이 최근 4주 동안 답한 24개 응답에서 게임 이름이 나온 횟수를 세었습니다. 이 질문은 스팀 최소 사양 검진 대상(저사양 질문)이 아니므로, <a href="{p}q/{LOW}/index.html">저사양 질문</a>에서 뽑힌 게임에는 검진표 링크를 달았습니다.</p>
<p class="meta">에디션 {esc(EDITION)} · {esc(WEEK_KO)} 측정 · 방법론 v{esc(METH)} · <a href="{esc(q['genrank_url'])}" target="_blank" rel="noopener">GenRank.com 질문 페이지 ↗</a></p>"""

        body = f"""
<main id="main">
  <div class="page-head">
    {crumbs([("홈", ""), ("PC 게임", "c/content-gaming-pc/"), ("질문", None)], p)}
    <h1>{esc(q['text'])}</h1>
{intro}
  </div>
  <section class="section" style="margin-top:26px">
    <div class="section-head"><h2>AI {PANEL_N}곳이 많이 꺼낸 게임</h2><span class="side">상위 {len(q['top'])}개 · 4주 24회 응답</span></div>
    {table}
    <p class="small" style="margin-top:10px">정렬은 최근 4주 24회 응답에서 이름이 나온 횟수 순입니다. GenRank.com 질문 페이지의 공식 점수 순위와는 다를 수 있습니다. <a href="{esc(q['genrank_url'])}" target="_blank" rel="noopener">공식 순위 보기 ↗</a></p>
  </section>
  {stats if main else ''}
  <section class="section">
    <div class="section-head"><h2>AI {PANEL_N}곳의 실제 답변</h2><span class="side">원문 그대로 · {esc(WEEK_KO)}</span></div>
    <div class="faq">
{answers}
    </div>
  </section>
</main>"""

        title = f"{q['text']} — AI {PANEL_N}곳 추천 게임과 스팀 사양 | 저사양 게임 검진소"
        if main:
            desc = f"GenRank.com 질문 '{q['text']}'에 AI {PANEL_N}곳이 최근 4주 24회 응답한 결과 {q['total_entities']}개 게임을 스팀 최소 사양·가격과 대조했습니다. 4GB 노트북 통과 {FACTS['pass']['4gb']}개. ({EDITION}주 · {WEEK_SHORT} 측정)"
        else:
            desc = f"GenRank.com PC 게임 질문 '{q['text']}'에 AI {PANEL_N}곳이 최근 4주 24회 응답에서 가장 많이 꺼낸 게임 상위 20개와 답변 원문. ({EDITION}주 · {WEEK_SHORT} 측정)"
        ld = [{
            "@context": "https://schema.org", "@type": "WebPage", "name": q["text"], "url": url_of(f"/q/{slug}/"),
            "description": desc, "inLanguage": "ko",
            "isPartOf": {"@type": "WebSite", "name": SITE_NAME, "url": url_of("/")},
            "about": {"@type": "Thing", "name": q["text"], "sameAs": q["genrank_url"]},
        }]
        page_path(f"/q/{slug}/").write_text(layout(title, desc, f"/q/{slug}/", f"q-{slug}.png", body, jsonld=ld, body_class="page-question"), encoding="utf-8")


# ---------------------------------------------------------------- category page
def build_category() -> None:
    p = prefix_for("/c/content-gaming-pc/")
    rows = []
    for r in CAT["rankings"]:
        g = BY_SLUG.get(r["slug"])
        url = f'{p}g/{r["slug"]}/index.html' if g else r["genrank_url"]
        ext = "" if g else ' target="_blank" rel="noopener"'
        pr = r.get("previous_rank")
        if pr is None:
            delta = '<span class="small">새 진입</span>'
        elif pr > r["rank"]:
            delta = f'<span style="color:#0a7a2f;font-weight:700">▲ {pr - r["rank"]}</span>'
        elif pr < r["rank"]:
            delta = f'<span style="color:#D52B1E;font-weight:700">▼ {r["rank"] - pr}</span>'
        else:
            delta = '<span class="small">–</span>'
        rows.append(
            f'<tr><td class="num">{r["rank"]}</td>'
            f'<td class="nm"><a href="{esc(url)}"{ext}>{esc(r["name"])}</a>'
            + (f' <span class="tag lime">검진표</span>' if g else "")
            + f'</td><td class="num">{r["score"]:.1f}</td><td class="num">{delta}</td></tr>'
        )
    qrows = "".join(
        f'<li><a href="{p}q/{esc(q["slug"])}/index.html">{esc(q["text"])}</a> <span class="small">— 게임 {q["total_entities"]}개 · AI {PANEL_N}곳</span></li>'
        for q in D["questions"]
    )
    body = f"""
<main id="main">
  <div class="page-head">
    {crumbs([("홈", ""), ("PC 게임", None)], p)}
    <h1>PC 게임</h1>
    <p class="sub">GenRank.com 한국어 지수의 PC 게임 카테고리입니다. 질문 {CAT['questions']}개의 점수를 합쳐 브랜드 {fmt_int(CAT['brands'] or 0)}개가 순위에 올랐습니다. 이 중 '저사양 노트북에서도 돌아가는 게임' 질문에서 뽑혀 스팀 최소 사양까지 검진한 게임에는 <span class="tag lime">검진표</span> 표시가 붙습니다.</p>
    <p class="meta">에디션 {esc(EDITION)} · {esc(WEEK_KO)} 측정 · 방법론 v{esc(METH)} · <a href="{esc(CAT['genrank_url'])}" target="_blank" rel="noopener">GenRank.com PC 게임 페이지 ↗</a></p>
  </div>
  <section class="section" style="margin-top:26px">
    <div class="section-head"><h2>GenRank.com PC 게임 순위</h2><span class="side">상위 {len(CAT['rankings'])}개</span></div>
    <div class="table-wrap"><table class="data">
      <thead><tr><th class="num">순위</th><th>게임</th><th class="num">점수</th><th class="num">지난주 대비</th></tr></thead>
      <tbody>{''.join(rows)}</tbody></table></div>
    <p class="small" style="margin-top:10px">점수는 GenRank.com이 이 카테고리의 질문 점수를 합산한 값(GenRank 지수)이며, 최신 측정 주 기준입니다. <a href="{esc(CAT['genrank_url'])}" target="_blank" rel="noopener">출처: GenRank.com ↗</a></p>
  </section>
  <section class="section">
    <div class="section-head"><h2>이 카테고리의 질문</h2><span class="side">질문 {len(D['questions'])}개</span></div>
    <ul style="margin:10px 0 0;padding-left:1.2em">{qrows}</ul>
    <p style="margin-top:16px"><a class="btn" href="{p}index.html">저사양 게임 검진기 →</a></p>
  </section>
</main>"""
    title = f"PC 게임 GenRank 순위 — AI {PANEL_N}곳이 뽑은 PC 게임 {fmt_int(CAT['brands'] or 0)}개 | 저사양 게임 검진소"
    desc = f"GenRank.com PC 게임 카테고리 {EDITION}주({WEEK_SHORT} 측정) 순위 상위 40개. 질문 {CAT['questions']}개, 브랜드 {fmt_int(CAT['brands'] or 0)}개. 저사양 질문에서 뽑힌 게임은 스팀 최소 사양 검진표로 연결됩니다."
    ld = [{"@context": "https://schema.org", "@type": "WebPage", "name": "PC 게임", "url": url_of("/c/content-gaming-pc/"), "inLanguage": "ko"}]
    page_path("/c/content-gaming-pc/").write_text(layout(title, desc, "/c/content-gaming-pc/", "category.png", body, jsonld=ld, body_class="page-category"), encoding="utf-8")


# ---------------------------------------------------------------- game pages
def build_games() -> None:
    for idx, g in enumerate(GAMES):
        slug = g["slug"]
        p = prefix_for(f"/g/{slug}/")
        s = g.get("steam") or {}
        prev_g = GAMES[idx - 1] if idx > 0 else None
        next_g = GAMES[idx + 1] if idx < len(GAMES) - 1 else None

        # 판정 프리셋 카드
        vcards = []
        for pr in D["presets"]:
            v = g["verdicts"][pr["id"]]
            detail = v["detail"]
            if g["steam_status"] == "steam" and s:
                detail += f" · 최소 메모리 {s.get('ram_text') or '미표기'} · 저장 {s.get('storage_text') or '미표기'}"
            vcards.append(
                f'<div class="v"><p class="cap">{pr["ram_gb"]}GB · 저장 {pr["storage_gb"]}GB 노트북</p>'
                f'<span class="stamp {v["code"] if v["code"] in ("pass", "fail") else ("na" if v["code"] == "na" else "unknown")}">{esc(v["label"])}</span>'
                f'<p>{esc(detail)}</p></div>'
            )

        # 스팀 블록
        if g["steam_status"] == "steam" and s:
            lang = "한국어 지원" + (" (음성)" if s.get("ko_audio") else " (자막)")
            if not s.get("ko"):
                lang = "한국어 미지원"
            price_line = fmt_won(s.get("price_now")) if s.get("price_known") and s.get("price_now") is not None else "가격 정보 없음"
            if s.get("price_known") and s.get("discount_percent") and s.get("price_initial") is not None:
                price_line += f' <span class="was">{esc(fmt_won(s.get("price_initial")))}</span> <span class="disc">−{int(s["discount_percent"])}%</span>'
            kv = f"""
<dl class="kv">
  <dt>현재 가격</dt><dd><b>{price_line}</b></dd>
  <dt>출시</dt><dd>{esc(s.get('release_date') or '-')}</dd>
  <dt>한국어</dt><dd><b>{esc(lang)}</b></dd>
  <dt>같이 하기</dt><dd>{'협동 가능' if s.get('coop') else ('멀티플레이어' if s.get('multiplayer') else '싱글 플레이어')}</dd>
  <dt>장르</dt><dd>{esc(', '.join(s.get('genres') or []) or '-')}</dd>
  <dt>메타크리틱</dt><dd>{esc(str(s.get('metacritic')) if s.get('metacritic') else '-')}</dd>
</dl>
<p style="margin-top:14px"><a class="btn small" href="{esc(s.get('store_url'))}" target="_blank" rel="noopener nofollow">스팀 상점에서 보기 ↗</a></p>
<h3>스팀 최소 사양 <span class="small">(스팀 상점 원문)</span></h3>
<pre class="req">{esc(s.get('min_text') or '스팀 상점에 최소 사양이 적혀 있지 않습니다.')}</pre>
<p class="small" style="margin-top:8px">스팀 상점 페이지의 '최소 사양' 원문을 그대로 옮겼습니다. 판정에는 이 중 <b>메모리</b>와 <b>저장 공간</b>만 사용했습니다. 그래픽 카드·CPU는 위 원문을 확인하세요.</p>
"""
            if g.get("steam_note"):
                kv += f'<p class="small" style="margin-top:8px">※ {esc(g["steam_note"])}</p>'
        else:
            if g["steam_status"] == "other_platform":
                msg = f'이 게임은 <b>{esc(g.get("platform") or "스팀 밖 런처")}</b>에서 받는 게임이라 스팀 상점의 최소 사양과 대조하지 않았습니다.'
            elif g["steam_status"] == "series":
                msg = 'GenRank.com 답변에 <b>시리즈 이름</b>으로 나와 대표작을 특정하지 않았습니다. 스팀 최소 사양 대조는 하지 않았습니다.'
            else:
                msg = '스팀 상점에서 대표 앱을 특정하지 못해 최소 사양 대조를 하지 않았습니다.' + (f' ({esc(g.get("steam_note"))})' if g.get("steam_note") else "")
            kv = f'<div class="note"><p style="margin:0">{msg}</p></div>'

        # AI별 언급
        bd = g.get("ai_breakdown") or []
        if bd:
            bd_html = '<ul class="breakdown">' + "".join(
                f'<li><span>{esc(m["name"])}</span><span class="m">{m["mentions"]}/{m["trials"]}{(" · 평균 " + str(round(m["mean_rank"], 1)) + "위") if m.get("mean_rank") is not None else ""}</span></li>'
                for m in bd) + '</ul>'
        else:
            bd_html = '<p class="small">AI별 세부 수치를 읽지 못했습니다.</p>'

        # 다른 질문
        other_q = []
        for oq in g.get("other_questions", []):
            qmeta = Q_BY_SLUG.get(oq["slug"])
            if not qmeta:
                continue
            other_q.append(f'<li><a href="{p}q/{esc(oq["slug"])}/index.html">{esc(qmeta["text"])}</a> <span class="small">{oq["mentions"]}/{oq["trials"]}회 · {oq["models_mentions"]}곳</span></li>')
        other_html = f'<ul style="margin:6px 0 0;padding-left:1.1em">{"".join(other_q)}</ul>' if other_q else '<p class="small">다른 PC 게임 질문에서는 이름이 나오지 않았습니다.</p>'

        co_html = ""
        if g.get("co_mentions"):
            lis = []
            for c in g["co_mentions"]:
                if c["slug"] in BY_SLUG:
                    lis.append(f'<li><a href="{p}g/{esc(c["slug"])}/index.html">{esc(c["name"])}</a> <span class="small">{c["answers"]}개 답변에서 함께</span></li>')
                else:
                    lis.append(f'<li><a href="https://www.genrank.com/ko-kr/e/{esc(c["slug"])}" target="_blank" rel="noopener">{esc(c["name"])} ↗</a> <span class="small">{c["answers"]}개 답변에서 함께</span></li>')
            co_html = '<ul style="margin:6px 0 0;padding-left:1.1em">' + "".join(lis) + "</ul>"
        src_html = ""
        if g.get("sources"):
            src_html = '<p class="small" style="margin:8px 0 0">AI 답변이 인용한 출처: ' + " · ".join(f'{esc(x["domain"])} ({x["answers"]})' for x in g["sources"]) + "</p>"

        desc_txt = g.get("description") or f"GenRank.com의 질문 '저사양 노트북에서도 돌아가는 게임 추천해 줘'에서 최근 4주 24회 중 {g['mentions']}회 언급된 게임입니다."
        cat_line = f" · PC 게임 {g['category_rank']}위/{g['category_total']}" if g.get("category_rank") else ""

        body = f"""
<main id="main">
  <div class="page-head">
    {crumbs([("홈", ""), ("저사양 질문", f"q/{LOW}/"), ("게임 검진표", None)], p)}
    <h1>{esc(g['name'])}</h1>
    <p class="sub">{esc(desc_txt)}</p>
    <p class="meta">저사양 질문 언급 순 {g['mention_order']}위 · 최근 4주 {g['trials']}회 중 <b>{g['mentions']}회</b> 언급 · AI {PANEL_N}곳 중 <b>{g['models_mentions']}곳</b>{cat_line} · {esc(EDITION)}주 · {esc(WEEK_KO)} 측정</p>
  </div>
  <section class="spec" style="margin-top:20px">
    <div class="verdicts">
      {''.join(vcards)}
    </div>
    <p class="small" style="margin-top:10px">판정은 스팀 최소 사양의 메모리·저장 공간만 비교한 1차 검진입니다. <a href="{p}index.html?ram=8&amp;storage=30#results">검진기에서 내 사양으로 다시 보기 →</a></p>
  </section>

  <section class="section" style="margin-top:32px">
    <div class="cols">
      <div>
        <h2>스팀 상점 기록</h2>
        {kv}
        <h3>AI별 언급 (최근 4주)</h3>
        {bd_html}
        <p class="small" style="margin-top:6px">24회 = AI {PANEL_N}곳 × 4주. 각 칸은 '언급한 응답 / 측정한 응답'입니다.</p>
      </div>
      <div>
        <h2>GenRank.com 기록</h2>
        <dl class="kv">
          <dt>측정 주</dt><dd><b>{esc(EDITION)}주 · {esc(WEEK_KO)}</b> · 방법론 v{esc(METH)}</dd>
          <dt>질문</dt><dd>저사양 노트북에서도 돌아가는 게임 추천해 줘</dd>
          <dt>원문</dt><dd><a href="{esc(g['genrank_url'])}" target="_blank" rel="noopener">GenRank.com 게임 페이지 ↗</a><br><a href="{esc(g['genrank_q_url'])}" target="_blank" rel="noopener">GenRank.com 질문 페이지 ↗</a><br><a href="https://www.genrank.com/ko-kr/c/content-gaming-pc" target="_blank" rel="noopener">GenRank.com PC 게임 카테고리 ↗</a></dd>
        </dl>
        <p style="margin-top:14px"><a class="btn small" href="{esc(g['genrank_url'])}" target="_blank" rel="noopener">GenRank.com에서 이 게임 보기 ↗</a></p>
        <h3>다른 질문에서도</h3>
        {other_html}
        {('<h3>같이 언급된 게임</h3>' + co_html) if co_html else ''}
        {src_html}
      </div>
    </div>
    <p class="small" style="margin-top:10px">스팀 상점 정보는 {esc(STEAM_DATE_KO)} 조회 기준입니다. 가격·할인은 바뀔 수 있습니다. 데이터 출처: GenRank.com · 스팀 상점 공개 정보.</p>
    <p style="margin-top:18px;display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap">
      {f'<a href="{p}g/{prev_g["slug"]}/index.html">← {esc(prev_g["name"])}</a>' if prev_g else '<span></span>'}
      {f'<a href="{p}g/{next_g["slug"]}/index.html">{esc(next_g["name"])} →</a>' if next_g else '<span></span>'}
    </p>
  </section>
</main>"""

        if g["steam_status"] == "steam" and s:
            title = f"{g['name']} — 스팀 최소 사양 {s.get('ram_text') or ''}/{s.get('storage_text') or ''} · 한국어 {'지원' if s.get('ko') else '미지원'} · {fmt_won(s.get('price_now')) if s.get('price_known') else '가격'} | 저사양 게임 검진소"
            desc = f"AI {PANEL_N}곳이 '저사양 노트북에서도 돌아가는 게임'으로 {g['trials']}회 중 {g['mentions']}회 언급한 {g['name']}. 스팀 최소 사양 메모리 {s.get('ram_text') or '미표기'}·저장 {s.get('storage_text') or '미표기'}, 한국어 {'지원' if s.get('ko') else '미지원'}, 현재 {fmt_won(s.get('price_now'))}. 4GB·8GB·16GB 판정과 스팀 최소 사양 원문."
        else:
            title = f"{g['name']} — AI가 '저사양'으로 꼽은 게임 검진표 | 저사양 게임 검진소"
            desc = f"AI {PANEL_N}곳이 '저사양 노트북에서도 돌아가는 게임'으로 {g['trials']}회 중 {g['mentions']}회 언급한 {g['name']}. 스팀 최소 사양 대조 결과와 GenRank.com 원문 링크."
        ld = [
            {"@context": "https://schema.org", "@type": "WebPage", "name": g["name"], "url": url_of(f"/g/{slug}/"), "description": desc, "inLanguage": "ko"},
            {"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
                {"@type": "ListItem", "position": 1, "name": "홈", "item": url_of("/")},
                {"@type": "ListItem", "position": 2, "name": "저사양 질문", "item": url_of(f"/q/{LOW}/")},
                {"@type": "ListItem", "position": 3, "name": g["name"], "item": url_of(f"/g/{slug}/")},
            ]},
        ]
        page_path(f"/g/{slug}/").write_text(layout(title, desc, f"/g/{slug}/", f"g-{slug}.png", body, jsonld=ld, body_class="page-game"), encoding="utf-8")


# ---------------------------------------------------------------- spec pages
def build_specs() -> None:
    for pr in D["presets"]:
        pid = pr["id"]
        p = prefix_for(f"/spec/{pid}/")
        ram, sto = pr["ram_gb"], pr["storage_gb"]
        c = summary_counts(ram, sto)
        passed = sorted([g for g in GAMES if verdict_for(g, ram, sto)["code"] == "pass"], key=lambda x: x["mention_order"])
        failed = sorted([g for g in GAMES if verdict_for(g, ram, sto)["code"] == "fail"], key=lambda x: x["mention_order"])
        rows = []
        for g in passed:
            s = g.get("steam") or {}
            rows.append(
                f'<tr><td class="num">{g["mention_order"]}</td>'
                f'<td class="nm"><a href="{p}g/{g["slug"]}/index.html">{esc(g["name"])}</a></td>'
                f'<td class="num">{g["mentions"]}/{g["trials"]}</td>'
                f'<td class="num">{esc(s.get("ram_text") or "-")} / {esc(s.get("storage_text") or "-")}</td>'
                f'<td>{"지원" if s.get("ko") else "미지원"}</td>'
                f'<td class="num">{esc(fmt_won(s.get("price_now")) if s.get("price_known") else "가격 미표시")}</td></tr>'
            )
        fail_html = ""
        if failed:
            fail_html = ('<p class="lead" style="margin-top:24px"><b>이 사양에서 부적합한 게임</b>: ' +
                         " · ".join(f'<a href="{p}g/{g["slug"]}/index.html">{esc(g["name"])}</a> ({esc(verdict_for(g, ram, sto)["detail"])})' for g in failed) + '</p>')
        body = f"""
<main id="main">
  <div class="page-head">
    {crumbs([("홈", ""), (f"{ram}GB 노트북", None)], p)}
    <h1>{ram}GB 노트북에서 돌아가는<br>AI 추천 게임</h1>
    <p class="sub">GenRank.com의 질문 '저사양 노트북에서도 돌아가는 게임 추천해 줘'에 나온 52개를, 스팀 상점 최소 사양 기준으로 메모리 <b>{ram}GB</b>·저장 공간 <b>{sto}GB</b>에서 검진했습니다. 스팀에서 사양까지 확인된 39개 중 <b>{c['pass']}개가 합격</b>, {c['fail']}개가 부적합입니다.</p>
    <p class="meta">에디션 {esc(EDITION)} · {esc(WEEK_KO)} 측정 · 스팀 상점 {esc(STEAM_DATE_KO)} 조회</p>
  </div>
  <section class="section" style="margin-top:26px">
    <div class="section-head"><h2>{ram}GB 노트북에서 돌아가는 게임 {len(passed)}개</h2><span class="side">4주 24회 응답 기준</span></div>
    <div class="table-wrap"><table class="data">
      <thead><tr><th class="num">언급 순</th><th>게임</th><th class="num">언급</th><th class="num">최소 사양</th><th>한국어</th><th class="num">현재 가격</th></tr></thead>
      <tbody>{''.join(rows)}</tbody></table></div>
    {fail_html}
    <p style="margin-top:18px"><a class="btn" href="{p}index.html?ram={ram}&amp;storage={sto}#results">이 설정으로 검진기 열기 →</a> <a class="btn ghost" href="{p}index.html">다른 사양으로 보기</a></p>
  </section>
</main>"""
        title = f"{ram}GB 노트북에서 돌아가는 AI 추천 게임 {len(passed)}개 — 스팀 최소 사양 검진 | 저사양 게임 검진소"
        desc = f"GenRank.com AI 6곳이 '저사양 노트북에서도 돌아가는 게임'으로 추천한 52개를 스팀 최소 사양으로 검진. 메모리 {ram}GB·저장 공간 {sto}GB 기준 {len(passed)}개 합격, {len(failed)}개 부적합. ({EDITION}주 · {WEEK_SHORT} 측정)"
        ld = [{"@context": "https://schema.org", "@type": "WebPage", "name": f"{ram}GB 노트북에서 돌아가는 AI 추천 게임", "url": url_of(f"/spec/{pid}/"), "inLanguage": "ko"}]
        page_path(f"/spec/{pid}/").write_text(layout(title, desc, f"/spec/{pid}/", f"spec-{pid}.png", body, jsonld=ld, body_class="page-spec"), encoding="utf-8")


# ---------------------------------------------------------------- about
def build_about() -> None:
    p = prefix_for("/about/")
    panel_rows = "".join(f'<li><b>{esc(m["name"])}</b> — 가중치 {round(m["weight"]*100)}%</li>' for m in PANEL)
    body = f"""
<main id="main">
  <div class="page-head">
    {crumbs([("홈", ""), ("방법과 출처", None)], p)}
    <h1>방법과 출처</h1>
    <p class="sub">저사양 게임 검진소가 무엇을, 어디서 가져와, 어떻게 판정하는지 적었습니다.</p>
  </div>
  <section class="section prose">
    <h2>무엇을 하는 서비스인가</h2>
    <p>겨울방학이나 연말에 오래된 노트북으로 뭘 할지 찾을 때, 또는 스팀 세일을 보고 있는데 내 노트북에서 돌아갈지 모를 때 여는 도구입니다. GenRank.com의 질문 <b>"저사양 노트북에서도 돌아가는 게임 추천해 줘"</b>에 AI {PANEL_N}곳이 최근 4주 동안 답한 24개 응답에서 게임 이름을 세고, 그 게임들을 스팀 상점의 실제 <b>최소 사양(메모리·저장 공간)</b>·<b>한국어 지원</b>·<b>현재 가격</b>과 대조했습니다.</p>

    <h2>데이터 출처</h2>
    <p>모든 AI 추천 수치는 <b>GenRank.com API v2</b>의 응답에서 계산했습니다(에디션 {esc(EDITION)} · {esc(WEEK_KO)} 측정 · 방법론 v{esc(METH)}).</p>
    <ul>
      <li><code>GET /categories/content-gaming-pc/questions?language=ko</code> — PC 게임 질문 7개</li>
      <li><code>GET /questions/gaming-pc-best-general-5/results?language=ko</code> — '저사양 노트북에서도 돌아가는 게임 추천해 줘'의 AI별 답변 원문·게임 목록·4주 셀</li>
      <li><code>GET /questions/{{slug}}/results?language=ko</code> — 나머지 PC 게임 질문 6개</li>
      <li><code>GET /entities/{{slug}}/overview?language=ko</code> — 게임 설명·카테고리 순위·AI별 언급·함께 언급된 게임·인용 출처</li>
      <li><code>GET /categories/content-gaming-pc/rankings?language=ko</code> — PC 게임 카테고리 공식 순위</li>
      <li><code>GET /runs?language=ko</code>, <code>GET /models?language=ko</code>, <code>GET /methodology?language=ko</code> — 측정 주·패널·방법론</li>
    </ul>
    <p>스팀 정보는 Valve의 공개 상점 API(<code>store.steampowered.com/api/appdetails</code>, <code>cc=KR&amp;l=korean</code>)에서 {esc(STEAM_DATE_KO)} 조회했습니다. 최소 사양 원문·한국어 지원·가격·할인·협동 여부가 여기서 옵니다.</p>
    <div class="note"><b>출처: GenRank.com</b> · 스팀 상점 공개 정보. AI 추천 순위는 품질·판매 순위가 아니며, GenRank.com과 Valve Corporation은 이 서비스와 무관합니다.</div>

    <h2>검진 방식</h2>
    <ol>
      <li><b>언급 횟수</b>: 이 질문의 최근 4주 셀에서 현재 패널 AI {PANEL_N}곳(각 4회)의 '이름이 나온 응답 수'를 더해 24회 중 몇 회인지 셉니다. 'AI {PANEL_N}곳 중 몇 곳'은 그중 한 번이라도 언급한 서비스 수입니다.</li>
      <li><b>스팀 최소 사양</b>: 스팀 상점 '최소 사양' 원문에서 <b>메모리</b>와 <b>저장 공간</b> 값을 읽어 MB로 환산합니다.</li>
      <li><b>판정</b>: 내 노트북의 메모리·저장 공간이 모두 최소값 이상이면 <b>합격</b>, 하나라도 모자라면 <b>부적합(메모리 부족 / 저장 공간 부족)</b>입니다. 그래픽 카드·CPU는 자동 판정하지 않고 원문을 그대로 보여 줍니다(내장 그래픽 노트북은 그래픽 항목을 꼭 확인하세요).</li>
      <li><b>판정 보류</b>: 스팀 상점 밖 게임(라이엇 게임즈 런처·배틀넷·자체 런처), '시리즈' 이름으로 추천된 게임, 스팀에서 대표 앱을 특정하지 못한 게임은 <b>스팀 밖 · 시리즈 · 확인 불가</b>로 두고 점수를 매기지 않습니다.</li>
    </ol>
    <h3>현재 패널 (GenRank.com 한국어 지수)</h3>
    <ul>{panel_rows}</ul>
    <p class="small">이 표는 GenRank.com <code>/models?language=ko</code> 응답 {esc(FETCHED)} 기준입니다.</p>

    <h2>갱신 구조</h2>
    <p>이 사이트는 정적 HTML입니다. API 키는 저장소·화면·브라우저에 없고, GitHub Actions의 secret(<code>GENRANK_API_KEY</code>)으로 빌드할 때만 씁니다.</p>
    <ul>
      <li>매주 월요일(한국 시간) 자동 실행: 지난주 일요일 측정이 <code>completed</code>가 되면 GenRank.com API를 다시 읽고, 스팀 가격·할인도 다시 받아 페이지를 다시 만듭니다.</li>
      <li>응답은 JSON으로 저장해 두고 ETag로 304를 재사용합니다. 429(Retry-After)·503은 문서의 지침대로 기다렸다가 재시도하고, 분당 한도(개발 트랙 30건)를 넘지 않게 요청 간격을 둡니다.</li>
      <li>이번 주 갱신이 실패하면 지난 성공 스냅샷을 그대로 두고 모든 페이지 상단에 <b>"지난 측정 기준"</b> 안내 띠를 띄웁니다.</li>
      <li>화면 필터는 모두 브라우저 안에서 계산합니다. 서버 호출·계정·추적·쿠키가 없습니다.</li>
    </ul>
    <p>API 경로와 실행 방법은 저장소의 <code>README.md</code>에 그대로 적어 두었습니다.</p>

    <h2>검색 노출</h2>
    <p>모든 페이지는 정적 HTML에 내용이 들어 있고(서버 렌더링과 같은 결과), 페이지마다 고유한 제목·설명·공유 그림(og:image 1200×630)을 가집니다. 브랜드(게임) 52개, 질문 7개, 카테고리 1개, 사양 3개마다 따로 열리는 주소가 있습니다.</p>

    <h2>한계와 주의</h2>
    <ul>
      <li>스팀 상점의 '최소 사양'은 개발사가 적은 값이고, 실제 체감 성능은 CPU·그래픽·해상도·프레임 설정에 따라 달라집니다.</li>
      <li>가격·할인은 {esc(STEAM_DATE_KO)} 조회 기준이며 수시로 바뀝니다. 스팀 상점에서 최종 가격을 확인하세요.</li>
      <li>GenRank.com의 4주 셀은 표본이 작을 수 있습니다(24회). 질문 하나의 수치는 흐름으로 보고, 판단 근거는 게임별 카드의 원문 저장소 질문·브랜드 페이지에서 확인하세요.</li>
      <li>AI가 '저사양'으로 추천한 게임이라도 실제 요구 사양은 다양합니다. 이 서비스는 그 차이를 보여 주기 위해 만들었습니다.</li>
    </ul>

    <h2>만든 사람과 도구</h2>
    <p>GenRank.com 제1회 개발·영상 공모전 2027 <b>개발 트랙</b> 출품작입니다. 기획·코드·화면·문구 작성에 AI 코딩 도구(Anthropic Claude 기반 개인 비서)를 사용했고, 데이터·수치는 전부 GenRank.com API v2와 스팀 상점 공개 정보의 실제 응답입니다. 지어낸 값은 없습니다.</p>
    <p>글꼴은 Black Han Sans, IBM Plex Sans KR, Space Mono, Archivo Black (모두 SIL Open Font License 1.1)을 저장소에 함께 두고 썼습니다. 외부 JS 라이브러리·추적 도구·광고는 쓰지 않았습니다.</p>
    <p style="margin-top:20px"><a class="btn" href="{p}index.html">검진기로 돌아가기 →</a></p>
  </section>
</main>"""
    title = "방법과 출처 — 저사양 게임 검진소 | GenRank.com API v2 × 스팀 최소 사양"
    desc = f"저사양 게임 검진소의 데이터 출처(GenRank.com API v2, 스팀 상점), 판정 방식, 주간 갱신 구조, API 키 보관, 한계를 정리했습니다. ({EDITION}주 · {WEEK_SHORT} 측정)"
    ld = [{"@context": "https://schema.org", "@type": "WebPage", "name": "방법과 출처", "url": url_of("/about/"), "inLanguage": "ko"}]
    page_path("/about/").write_text(layout(title, desc, "/about/", "about.png", body, jsonld=ld, body_class="page-about"), encoding="utf-8")


# ---------------------------------------------------------------- extras
def build_extras() -> None:
    # favicon
    (SITE / "favicon.svg").write_text(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><rect width="36" height="36" fill="#12140E"/>'
        '<rect x="5" y="7" width="26" height="17" fill="#C8F53F"/><rect x="15" y="25" width="6" height="3" fill="#F2EDDC"/>'
        '<rect x="10" y="28" width="16" height="2.5" fill="#F2EDDC"/><path d="M18 10.5v10M13 15.5h10" stroke="#12140E" stroke-width="2.6"/></svg>',
        encoding="utf-8")
    # 404
    body = f"""
<main id="main">
  <div class="page-head">
    <p class="eyebrow">404 · NOT FOUND</p>
    <h1>이 검진표는 없습니다</h1>
    <p class="sub">주소가 바뀌었거나 없는 페이지입니다. 검진기에서 다시 찾아보세요.</p>
    <p style="margin-top:16px"><a class="btn" href="{url_of('/')}">검진기로 가기 →</a> <a class="btn ghost" href="{url_of('/q/' + LOW + '/')}">저사양 질문 보기</a></p>
  </div>
</main>"""
    # 404 uses depth 0 (served at any path, relative links may break on deep 404; use absolute paths from site root via leading /? GitHub Pages project site prefix issue. Use relative "index.html" is fine from /404.html).
    (SITE / "404.html").write_text(layout("페이지를 찾을 수 없습니다 — 저사양 게임 검진소", "404", "/404.html", "home.png", body, prefix_override=SITE_URL + "/"), encoding="utf-8")

    # robots
    (SITE / "robots.txt").write_text(
        "User-agent: *\nAllow: /\n\nSitemap: " + SITE_URL + "/sitemap.xml\n", encoding="utf-8")

    # sitemap
    urls = ["/"]
    urls += [f"/q/{q['slug']}/" for q in D["questions"]]
    urls += ["/c/content-gaming-pc/"]
    urls += [f"/g/{g['slug']}/" for g in GAMES]
    urls += [f"/spec/{pr['id']}/" for pr in D["presets"]]
    urls += ["/about/"]
    lastmod = WEEK
    items = "".join(f"  <url><loc>{esc(SITE_URL + u)}</loc><lastmod>{lastmod}</lastmod></url>\n" for u in urls)
    (SITE / "sitemap.xml").write_text(
        '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + items + "</urlset>\n", encoding="utf-8")

    # llms.txt
    llms = f"""# 저사양 게임 검진소 (Low-Spec Game Clinic)

> GenRank.com AI {PANEL_N}곳이 '저사양 노트북에서도 돌아가는 게임'으로 추천한 52개를 스팀 상점 최소 사양·한국어·가격과 대조해, 내 노트북에서 돌아가는 게임만 골라 주는 정적 웹 도구.
> 에디션 {EDITION} · {WEEK_KO} 측정 · 방법론 v{METH} · 스팀 조회 {STEAM_DATE_KO}
> 데이터 출처: GenRank.com (https://www.genrank.com) · 스팀 상점 공개 정보

## 핵심 페이지
- 홈 검진기: {url_of('/')}
- 저사양 질문: {url_of('/q/' + LOW + '/')}
- PC 게임 카테고리: {url_of('/c/content-gaming-pc/')}
- 방법과 출처: {url_of('/about/')}

## 사실
- AI 추천 52개 중 스팀에서 최소 사양을 확인한 게임 {FACTS['steam_confirmed']}개.
- 4GB·30GB 노트북 기준 합격 {FACTS['pass']['4gb']}개, 부적합 {FACTS['fail_ram']['4gb'] + FACTS['fail_both']['4gb']}개.
- 스팀에서 확인된 39개 중 한국어 미지원 {FACTS['ko_missing']}개, 할인 중 {FACTS['discount_count']}개.
- 게임별 검진표: {url_of('/g/')}<slug>/
"""
    (SITE / "llms.txt").write_text(llms, encoding="utf-8")
    (SITE / ".nojekyll").write_text("", encoding="utf-8")


def main() -> None:
    # 오래된 생성 페이지 정리 (assets/, favicon 등은 유지)
    for d in ("q", "g", "c", "spec", "about", "og"):
        t = SITE / d
        if t.exists():
            shutil.rmtree(t)
    OG_DIR.mkdir(parents=True, exist_ok=True)
    make_og_images()
    build_home()
    build_questions()
    build_category()
    build_games()
    build_specs()
    build_about()
    build_extras()
    # 검증: API 키 문자열이 결과물에 없는지
    leaks = []
    for f in SITE.rglob("*"):
        if f.is_file() and f.suffix in (".html", ".js", ".css", ".json", ".txt", ".xml", ".svg"):
            t = f.read_text(encoding="utf-8", errors="ignore")
            if "grk_" in t or "GENRANK_API_KEY" in t and f.name not in ("style.css",):
                # about 페이지는 환경변수 이름을 설명으로 언급하므로 grk_ 만 엄격히 본다
                if "grk_" in t:
                    leaks.append(str(f))
    n_html = len(list(SITE.rglob("*.html")))
    n_og = len(list(OG_DIR.glob("*.png")))
    print(f"[build] html={n_html} og={n_og} sitemap_urls={1+len(D['questions'])+1+len(GAMES)+len(D['presets'])+1} key_leaks={leaks}")


if __name__ == "__main__":
    main()
