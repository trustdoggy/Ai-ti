#!/usr/bin/env python3
"""주간 갱신: GenRank.com API v2 + 스팀 상점 공개 정보를 받아 data/genrank/ 에 저장한다.

사용:
  GENRANK_API_KEY=... python3 scripts/fetch_all.py

실패했을 때:
  - 이미 받아 둔 지난 스냅샷은 지우지 않고 그대로 두며 _fetch_meta.json 에 stale=true 를 남긴다.
  - 빌드 스크립트는 stale 이면 화면 상단에 "지난주 기준" 안내를 띄운다.
  - 키가 없으면(로컬에서 키 없이 빌드) 아무것도 덮어쓰지 않고 안내만 남긴다.
"""
from __future__ import annotations

import json
import os
import re
import sys
import time
import urllib.request
from datetime import datetime, timezone, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT = DATA / "genrank"
OUT.mkdir(parents=True, exist_ok=True)
KST = timezone(timedelta(hours=9))

sys.path.insert(0, str(Path(__file__).resolve().parent))
from genrank_api import GenRankClient, GenRankError, now_kst  # noqa: E402

CATEGORY_KEY = "content-gaming-pc"
LOWSPEC_SLUG = "gaming-pc-best-general-5"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36"


def write_json(path: Path, obj) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False), encoding="utf-8")


def read_json(path: Path, default=None):
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    return default


# ---------------------------------------------------------------- Steam
def strip_html(s: str) -> str:
    s = re.sub(r"(?i)<br\s*/?>", "\n", s or "")
    s = re.sub(r"(?i)</p>", "\n", s)
    s = re.sub(r"<[^>]+>", "", s)
    s = s.replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">")
    return s.strip()


def _num_mb(line: str) -> float | None:
    """'2.5GB', '512 MB RAM', '1GB Ram(XP)/2GB Ram' 같은 줄에서 가장 큰 용량을 MB 로."""
    if not line:
        return None
    vals = []
    for m in re.finditer(r"(\d+(?:[.,]\d+)?)\s*(GB|MB|기가바이트|메가바이트)", line, re.I):
        v = float(m.group(1).replace(",", "."))
        unit = m.group(2).upper()
        vals.append(v * 1024 if unit.startswith("G") or unit.startswith("기") else v)
    return max(vals) if vals else None


def parse_requirements(pc: dict | None) -> dict:
    res = {"min_text": "", "ram_mb": None, "storage_mb": None,
           "os": None, "cpu": None, "gpu": None, "notes": []}
    if not isinstance(pc, dict):
        return res
    raw = pc.get("minimum") or ""
    plain = strip_html(raw)
    # 한 줄 요약이 여러 줄로 이어진 경우 라벨:값 형태로 붙인다
    lines = [re.sub(r"\s+", " ", ln).strip(" :\t|") for ln in plain.splitlines()]
    lines = [ln for ln in lines if ln]
    res["min_text"] = "\n".join(lines)

    def find_block(labels: str):
        out = []
        for ln in lines:
            low = ln.lower()
            if re.match(rf"^\s*(?:{labels})\s*\*?\s*[:：]?", ln, re.I) or re.search(rf"(?:{labels})\s*\*?\s*[:：]", ln, re.I):
                out.append(ln)
        return out

    mem_lines = find_block(r"메모리|memory")
    for ln in mem_lines:
        v = _num_mb(ln)
        if v:
            res["ram_mb"] = v if res["ram_mb"] is None else max(res["ram_mb"], v)
    sto_lines = find_block(r"저장\s*공간|하드\s*디스크|hard\s*disk|hard\s*drive|storage|hdd")
    for ln in sto_lines:
        v = _num_mb(ln)
        if v:
            res["storage_mb"] = v if res["storage_mb"] is None else max(res["storage_mb"], v)

    def grab(labels: str):
        for ln in lines:
            if re.search(rf"(?:{labels})\s*\*?\s*[:：]", ln, re.I):
                val = re.split(r"[:：]", ln, maxsplit=1)[-1].strip()
                if val and len(val) > 1:
                    return val[:160]
        return None

    if res["ram_mb"] is None:
        head = re.split(r"권장|recommended", plain, maxsplit=1, flags=re.I)[0]
        m = re.search(r"(\d+(?:[.,]\d+)?)\s*(GB|MB)\s*RAM", head, re.I)
        if m:
            v = float(m.group(1).replace(",", "."))
            res["ram_mb"] = v * 1024 if m.group(2).upper() == "GB" else v
    res["os"] = grab(r"운영\s*체제|operating\s*system|\bOS\b")
    res["cpu"] = grab(r"프로세서|processor|\bCPU\b")
    res["gpu"] = grab(r"그래픽|graphics|video\s*card")
    return res


def parse_languages(html: str | None) -> dict:
    html = html or ""
    plain = strip_html(html)
    langs = [x.strip() for x in re.split(r",", plain.split("\n")[0] if "\n" in plain else re.split(r"\*", plain)[0]) if x.strip()]
    # '*음성이 지원되는 언어' 문구 제거
    langs = [re.sub(r"\*.*$", "", x).strip() for x in langs]
    langs = [x for x in langs if x and "지원되는 언어" not in x]
    ko_audio = bool(re.search(r"한국어\s*<strong>\s*\*", html)) or bool(re.search(r"Korean\s*<strong>\s*\*", html))
    ko_text = any(x == "한국어" or x.lower() == "korean" for x in langs) or ko_audio
    return {"languages": langs, "ko": bool(ko_text), "ko_audio": bool(ko_audio)}


def fetch_steam_appdetails(appid: int) -> dict | None:
    url = f"https://store.steampowered.com/api/appdetails?appids={appid}&cc=KR&l=korean"
    headers = {"User-Agent": UA, "Accept-Language": "ko-KR,ko;q=0.9", "Accept": "application/json"}
    for attempt in range(1, 4):
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=25) as r:
                data = json.load(r)
            d = data.get(str(appid), {})
            if not d.get("success"):
                return None
            return d["data"]
        except Exception as e:  # noqa: BLE001
            if attempt == 3:
                print(f"  steam {appid} 실패: {e}")
                return None
            time.sleep(3 * attempt)
    return None


def normalize_steam(appid: int, d: dict, note: str | None = None) -> dict:
    po = d.get("price_overview") or {}
    req = parse_requirements(d.get("pc_requirements"))
    lang = parse_languages(d.get("supported_languages"))
    cats = [c.get("description", "") for c in (d.get("categories") or [])]
    genres = [g.get("description", "") for g in (d.get("genres") or [])]
    coop = any(("협동" in c) or ("Co-op" in c) or ("Cooperative" in c) for c in cats)
    multi = any(("멀티플레이어" in c) or ("Multi-player" in c) or ("멀티" in c) for c in cats)
    is_free = bool(d.get("is_free"))
    price_known = bool(po) or is_free
    out = {
        "appid": appid,
        "name": d.get("name"),
        "is_free": is_free,
        "price_known": price_known,
        "price_final_krw": po.get("final") if po else (0 if is_free else None),
        "price_initial_krw": po.get("initial") if po else (0 if is_free else None),
        "discount_percent": po.get("discount_percent", 0) if po else 0,
        "currency": po.get("currency", "KRW"),
        "price_final_formatted": po.get("final_formatted") if po else ("무료" if is_free else None),
        "release_date": (d.get("release_date") or {}).get("date"),
        "coming_soon": (d.get("release_date") or {}).get("coming_soon", False),
        "languages": lang["languages"],
        "ko": lang["ko"],
        "ko_audio": lang["ko_audio"],
        "ram_mb": req["ram_mb"],
        "storage_mb": req["storage_mb"],
        "min_os": req["os"],
        "min_cpu": req["cpu"],
        "min_gpu": req["gpu"],
        "min_text": req["min_text"],
        "genres": genres,
        "categories": cats,
        "coop": coop,
        "multiplayer": multi,
        "metacritic": (d.get("metacritic") or {}).get("score"),
        "header_image": d.get("header_image"),
        "store_url": f"https://store.steampowered.com/app/{appid}/",
        "note": note,
    }
    return out


# ---------------------------------------------------------------- main
def main() -> int:
    meta_path = OUT / "_fetch_meta.json"
    prev_meta = read_json(meta_path, {}) or {}
    try:
        client = GenRankClient(OUT)
    except GenRankError as e:
        print(f"[건너뜀] {e}")
        return 0

    errors: list[str] = []
    try:
        runs = client.get("runs?language=ko&weeks=4", "runs")
        models = client.get("models?language=ko", "models")
        methodology = client.get("methodology?language=ko", "methodology")
        category = client.get(f"categories/{CATEGORY_KEY}?language=ko", "category")
        cat_questions = client.get(f"categories/{CATEGORY_KEY}/questions?language=ko&limit=100", "category_questions")
        cat_rankings = client.get(f"categories/{CATEGORY_KEY}/rankings?language=ko&limit=100", "category_rankings")

        national_ko = [r for r in runs.get("runs", []) if r.get("language") == "ko" and r.get("scope") == "national"]
        completed = sorted([r for r in national_ko if r.get("status") == "completed"], key=lambda r: r["week_start"], reverse=True)
        if not completed:
            raise GenRankError("완료된 한국어 국가 측정 주를 찾지 못했습니다")
        week_start = completed[0]["week_start"]
        previous_week = completed[1]["week_start"] if len(completed) > 1 else None

        # PC 게임 질문 7개(활성) 결과
        active_qs = [q for q in cat_questions.get("questions", []) if q.get("status") == "active"]
        for q in active_qs:
            client.get(f"questions/{q['slug']}/results?language=ko", f"questions/{q['slug']}")
            q["_fetched"] = True

        # 저사양 질문의 52개 게임: 엔티티 개요
        low = read_json(OUT / "questions" / f"{LOWSPEC_SLUG}.json")
        if not low:
            raise GenRankError("저사양 질문 응답을 읽지 못했습니다")
        ent_slugs = [e["slug"] for e in low.get("entities", [])]
        ent_ok = 0
        for slug in ent_slugs:
            cache = OUT / "entities" / f"{slug}.json"
            if cache.exists() and prev_meta.get("week_start") == week_start:
                ent_ok += 1
                continue
            try:
                client.get(f"entities/{slug}/overview?language=ko", f"entities/{slug}")
                ent_ok += 1
            except GenRankError as e:
                errors.append(f"entity {slug}: {e}")

        # 스팀 상점 정보 (키 불필요한 공개 엔드포인트) — 가격 변동을 매주 반영
        steam_map = read_json(DATA / "steam_map.json", {"entities": {}})
        steam_ok = 0
        for slug, item in steam_map.get("entities", {}).items():
            if item.get("status") != "steam" or not item.get("appid"):
                continue
            cache = OUT / "steam" / f"{item['appid']}.json"
            if cache.exists() and prev_meta.get("week_start") == week_start and prev_meta.get("steam_fetched_at") \
                    and (time.time() - float(prev_meta.get("steam_fetched_at_ts", 0))) < 6 * 3600:
                steam_ok += 1
                continue
            d = fetch_steam_appdetails(int(item["appid"]))
            if d:
                write_json(cache, normalize_steam(int(item["appid"]), d, item.get("note")))
                steam_ok += 1
            else:
                errors.append(f"steam {item['appid']}")
            time.sleep(1.0)

        fetched_at = now_kst()
        meta = {
            "ok": len(errors) == 0,
            "stale": False,
            "stale_reason": None,
            "fetched_at": fetched_at,
            "week_start": week_start,
            "previous_week": previous_week,
            "edition": edition_label(week_start),
            "methodology_version": (low.get("methodology_version") if low else None) or (methodology.get("current") or {}).get("version"),
            "api_version": (runs.get("meta") or {}).get("api_version"),
            "panel": [{"model_id": m["model_id"], "name": m["name"], "weight": m["weight"]} for m in models.get("models", [])],
            "low_spec_slug": LOWSPEC_SLUG,
            "category_key": CATEGORY_KEY,
            "entities_total": len(ent_slugs),
            "entities_fetched": ent_ok,
            "steam_fetched": steam_ok,
            "steam_fetched_at": fetched_at,
            "steam_fetched_at_ts": time.time(),
            "quota": client.state.get("last_quota"),
            "requests_total": client.state.get("requests_total"),
            "errors": errors,
        }
        write_json(meta_path, meta)
        print(f"[완료] week={week_start} edition={meta['edition']} questions={len(active_qs)} entities={ent_ok}/{len(ent_slugs)} steam={steam_ok} errors={len(errors)}")
        if errors:
            print("  경고:", "; ".join(errors[:5]))
        return 0

    except Exception as e:  # noqa: BLE001
        errors.append(str(e))
        prev_meta["stale"] = True
        prev_meta["stale_reason"] = str(e)[:300]
        prev_meta["last_attempt_at"] = now_kst()
        prev_meta["errors"] = errors
        write_json(meta_path, prev_meta)
        print(f"[실패] {e} — 지난 스냅샷을 그대로 둡니다 (stale=true)")
        return 0


def edition_label(week_start: str) -> str:
    """GenRank.com 이 쓰는 '2026-52' 형식: 주 시작(일) 다음 날(월)의 ISO 주 번호."""
    from datetime import date
    y, m, d = map(int, week_start.split("-"))
    dt = date(y, m, d) + timedelta(days=1)
    iso = dt.isocalendar()
    return f"{iso.year}-{iso.week:02d}"


if __name__ == "__main__":
    sys.exit(main())
