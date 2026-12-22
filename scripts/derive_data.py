#!/usr/bin/env python3
"""수집한 원본 JSON(data/genrank)에서 화면·정적 페이지가 쓰는 site_data.json 을 만든다."""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
RAW = DATA / "genrank"
OUT = DATA / "site_data.json"

PRESETS = [
    {"id": "4gb", "ram_gb": 4, "storage_gb": 30, "label": "4GB · 30GB"},
    {"id": "8gb", "ram_gb": 8, "storage_gb": 50, "label": "8GB · 50GB"},
    {"id": "16gb", "ram_gb": 16, "storage_gb": 100, "label": "16GB · 100GB"},
]
# 홈의 기본 검진 설정 (서버 렌더 기본값과 JS 기본값이 같아야 한다)
DEFAULT = {"ram_gb": 8, "storage_gb": 30, "budget": "all", "ko_only": False, "coop_only": False, "sort": "rank"}


def load(name: str):
    p = RAW / name
    if not p.exists():
        return None
    return json.loads(p.read_text(encoding="utf-8"))


def entity_stats(q: dict, panel_ids: list[str]) -> dict:
    """질문 응답(cells_4w)에서 현재 패널 6곳 기준 언급 통계를 계산한다."""
    allowed = set(panel_ids)
    agg: dict[str, dict] = {}
    for e in q.get("entities", []):
        agg[e["id"]] = {"id": e["id"], "slug": e["slug"], "name": e["name"],
                        "mentions": 0, "trials": 0, "models_mentions": 0, "models": [], "ranks": []}
    for c in q.get("cells_4w", {}).get("cells", []):
        if c["model_id"] not in allowed:
            continue
        a = agg.get(c["entity_id"])
        if a is None:
            continue
        a["mentions"] += c["mentions"]
        a["trials"] += c["trials"]
        if c["mentions"] > 0:
            a["models_mentions"] += 1
            a["models"].append({"model_id": c["model_id"], "mentions": c["mentions"], "trials": c["trials"],
                                "mean_rank": c.get("mean_rank")})
        if c.get("mean_rank") is not None:
            a["ranks"].append(c["mean_rank"])
    rows = []
    for a in agg.values():
        a["inclusion_pct"] = round(a["mentions"] / a["trials"] * 100, 1) if a["trials"] else 0.0
        a["mean_rank"] = round(sum(a["ranks"]) / len(a["ranks"]), 1) if a["ranks"] else None
        rows.append(a)
    rows.sort(key=lambda x: (-x["mentions"], -x["models_mentions"], x["mean_rank"] if x["mean_rank"] is not None else 99, x["name"]))
    for i, r in enumerate(rows, 1):
        r["mention_order"] = i
    return {r["slug"]: r for r in rows}


def verdict(g: dict, ram_gb: int, storage_gb: int) -> dict:
    """스팀 최소 사양(메모리·저장 공간)과 내 노트북을 비교한다."""
    if g.get("steam_status") != "steam" or not g.get("steam"):
        if g.get("steam_status") == "other_platform":
            return {"code": "na", "label": "스팀 밖", "detail": g.get("platform") or "스팀 상점 밖 게임"}
        if g.get("steam_status") == "series":
            return {"code": "na", "label": "시리즈", "detail": "대표작 특정 불가"}
        return {"code": "na", "label": "확인 불가", "detail": g.get("steam_note") or "스팀 정보 없음"}
    s = g["steam"]
    ram_mb, st_mb = s.get("ram_mb"), s.get("storage_mb")
    if ram_mb is None and st_mb is None:
        return {"code": "unknown", "label": "사양 미표기", "detail": "스팀에 최소 사양이 적혀 있지 않음"}
    ram_ok = ram_mb is None or ram_mb <= ram_gb * 1024
    st_ok = st_mb is None or st_mb <= storage_gb * 1024
    if ram_ok and st_ok:
        return {"code": "pass", "label": "합격", "detail": "최소 사양 충족 (메모리·저장 공간 기준)"}
    if not ram_ok and not st_ok:
        return {"code": "fail_both", "label": "부적합", "detail": "메모리·저장 공간 모두 부족"}
    if not ram_ok:
        return {"code": "fail_ram", "label": "메모리 부족", "detail": f"최소 메모리 {fmt_mb(ram_mb)} 필요"}
    return {"code": "fail_storage", "label": "저장 공간 부족", "detail": f"최소 저장 공간 {fmt_mb(st_mb)} 필요"}


def fmt_mb(mb: float | None) -> str:
    if mb is None:
        return "-"
    if mb >= 1024:
        g = mb / 1024
        return f"{g:.0f}GB" if abs(g - round(g)) < 0.05 else f"{g:.1f}GB"
    return f"{mb:.0f}MB"


def main() -> None:
    meta = load("_fetch_meta.json") or {}
    models = load("models.json") or {}
    panel = meta.get("panel") or [{"model_id": m["model_id"], "name": m["name"], "weight": m["weight"]} for m in models.get("models", [])]
    panel_ids = [m["model_id"] for m in panel]
    panel_names = {m["model_id"]: m["name"] for m in panel}

    cat_questions = load("category_questions.json") or {}
    cat_rankings = load("category_rankings.json") or {}
    category = load("category.json") or {}
    steam_map = json.loads((DATA / "steam_map.json").read_text(encoding="utf-8"))["entities"]

    q_files = sorted((RAW / "questions").glob("*.json"))
    q_by_slug: dict[str, dict] = {}
    q_raw: dict[str, dict] = {}
    q_meta_list = []
    for q in cat_questions.get("questions", []):
        if q.get("status") != "active":
            continue
        raw = load(f"questions/{q['slug']}.json")
        if not raw:
            continue
        q_raw[q["slug"]] = raw
        q_by_slug[q["slug"]] = entity_stats(raw, panel_ids)
        q_meta_list.append({
            "slug": q["slug"], "text": q["text"], "intent": q.get("intent"),
            "weeks_measured": q.get("weeks_measured"), "total_entities": len(raw.get("entities", [])),
            "genrank_url": f"https://www.genrank.com/ko-kr/q/{q['slug']}",
        })

    low_slug = meta.get("low_spec_slug", "gaming-pc-best-general-5")
    low_raw = q_raw.get(low_slug)
    low_stats = q_by_slug.get(low_slug, {})
    if not low_raw:
        raise SystemExit("저사양 질문 응답이 없습니다. scripts/fetch_all.py 를 먼저 실행하세요.")

    # 다른 질문에서 이 게임이 언급된 횟수(재료)
    cross: dict[str, list] = {}
    for slug, stats in q_by_slug.items():
        for gslug, st in stats.items():
            if st["mentions"] > 0:
                cross.setdefault(gslug, []).append({"slug": slug, "mentions": st["mentions"], "trials": st["trials"],
                                                     "models_mentions": st["models_mentions"]})

    games = []
    for e in low_raw.get("entities", []):
        slug = e["slug"]
        st = low_stats.get(slug) or {"mentions": 0, "trials": 0, "models_mentions": 0, "inclusion_pct": 0, "mean_rank": None,
                                      "mention_order": 0, "models": []}
        ov = load(f"entities/{slug}.json")
        sm = steam_map.get(slug, {})
        status = sm.get("status", "unmapped")
        steam = None
        if status == "steam" and sm.get("appid"):
            sd = load(f"steam/{sm['appid']}.json")
            if sd:
                steam = dict(sd)
                # Steam API 의 KRW 금액은 100분의 1 단위로 온다 (960000 -> ₩9,600)
                if steam.get("price_final_krw") is not None:
                    steam["price_now"] = int(round(steam["price_final_krw"] / 100))
                if steam.get("price_initial_krw") is not None:
                    steam["price_initial"] = int(round(steam["price_initial_krw"] / 100))
                steam["sel_url"] = steam.get("store_url")
                steam["ram_text"] = fmt_mb(steam.get("ram_mb"))
                steam["storage_text"] = fmt_mb(steam.get("storage_mb"))
        g = {
            "slug": slug,
            "name": e["name"],
            "mention_order": st["mention_order"],
            "mentions": st["mentions"],
            "trials": st["trials"],
            "inclusion_pct": st["inclusion_pct"],
            "models_mentions": st["models_mentions"],
            "mean_rank": st["mean_rank"],
            "models": [{"model_id": m["model_id"], "name": panel_names.get(m["model_id"], m["model_id"]),
                        "mentions": m["mentions"], "trials": m["trials"], "mean_rank": m.get("mean_rank")}
                       for m in st.get("models", [])],
            "ai_breakdown": [],
            "genrank_url": f"https://www.genrank.com/ko-kr/e/{slug}",
            "genrank_q_url": f"https://www.genrank.com/ko-kr/q/{low_slug}",
            "steam_status": status,
            "steam_appid": sm.get("appid"),
            "platform": sm.get("platform"),
            "steam_note": sm.get("note"),
            "steam": steam,
            "description": (ov or {}).get("entity", {}).get("description"),
            "category_rank": None,
            "category_total": None,
            "other_questions": [c for c in cross.get(slug, []) if c["slug"] != low_slug],
        }
        if ov:
            for c in ov.get("categories", []):
                if c.get("key") == meta.get("category_key", "content-gaming-pc"):
                    g["category_rank"] = c.get("rank")
                    g["category_total"] = c.get("total")
            g["co_mentions"] = [{"slug": c["slug"], "name": c["name"], "answers": c["answers"]} for c in ov.get("co_mentions", [])[:5]]
            g["sources"] = [{"domain": s["domain"], "answers": s["answers"]} for s in ov.get("sources", [])[:4]]
            ai_bd = []
            for oq in ov.get("questions", []):
                if oq.get("slug") == low_slug:
                    by_model = {m["model_id"]: m for m in oq.get("models", [])}
                    for mid in panel_ids:
                        mm = by_model.get(mid) or {}
                        ai_bd.append({
                            "model_id": mid, "name": panel_names.get(mid, mid),
                            "trials": mm.get("trials", 0), "mentions": mm.get("mentions", 0),
                            "mean_rank": mm.get("mean_rank"),
                        })
                    break
            g["ai_breakdown"] = ai_bd
        # 사양 프리셋별 판정
        g["verdicts"] = {p["id"]: verdict(g, p["ram_gb"], p["storage_gb"]) for p in PRESETS}
        games.append(g)

    games.sort(key=lambda x: x["mention_order"] or 999)

    # 질문별 목록(다른 질문 페이지용)
    questions_out = []
    for qm in q_meta_list:
        slug = qm["slug"]
        stats = sorted(q_by_slug[slug].values(), key=lambda x: x["mention_order"])
        top = []
        for st in stats[:20]:
            top.append({
                "slug": st["slug"], "name": st["name"], "mentions": st["mentions"], "trials": st["trials"],
                "models_mentions": st["models_mentions"], "mention_order": st["mention_order"],
                "in_lowspec": st["slug"] in low_stats,
                "genrank_url": f"https://www.genrank.com/ko-kr/e/{st['slug']}",
            })
        raw = q_raw[slug]
        responses = []
        model_names = {m["model_id"]: m["name"] for m in raw.get("models", [])}
        model_weights = {m["model_id"]: m["weight"] for m in raw.get("models", [])}
        for r in raw.get("responses", []):
            if r.get("status") != "ok":
                continue
            responses.append({
                "model_id": r["model_id"],
                "model_name": model_names.get(r["model_id"], r["model_id"]),
                "weight": model_weights.get(r["model_id"]),
                "measured_at": r.get("measured_at"),
                "text": r.get("response_text") or "",
                "cited": sorted({c.get("domain") for c in r.get("citations", []) if c.get("domain")}),
            })
        questions_out.append({
            **qm,
            "week_start": raw.get("week_start"),
            "methodology_version": raw.get("methodology_version"),
            "top": top,
            "responses": responses,
            "is_main": slug == low_slug,
        })

    # 카테고리 랭킹
    cat_rows = []
    for r in (cat_rankings.get("rankings") or [])[:40]:
        cat_rows.append({
            "rank": r.get("rank"), "slug": r.get("slug"), "name": r.get("name"), "score": r.get("score"),
            "previous_rank": r.get("previous_rank"),
            "genrank_url": f"https://www.genrank.com/ko-kr/e/{r.get('slug')}",
            "in_lowspec": r.get("slug") in low_stats,
        })

    # 발견 숫자들
    steam_games = [g for g in games if g["steam_status"] == "steam" and g["steam"]]
    def count_verdict(vid: str, code: str, limit_idx: int | None = None) -> int:
        n = 0
        for g in games:
            if limit_idx and g["mention_order"] > limit_idx:
                continue
            if g["verdicts"][vid]["code"] == code:
                n += 1
        return n

    def passes(vid: str, g: dict) -> bool:
        return g["verdicts"][vid]["code"] == "pass"

    disc = [g for g in steam_games if (g["steam"].get("discount_percent") or 0) > 0]
    facts = {
        "ai_total": len(games),
        "ai_models": len(panel),
        "steam_confirmed": len(steam_games),
        "other_platform": sum(1 for g in games if g["steam_status"] == "other_platform"),
        "series": sum(1 for g in games if g["steam_status"] == "series"),
        "unmapped": sum(1 for g in games if g["steam_status"] == "unmapped"),
        "req_parsed": sum(1 for g in steam_games if g["steam"].get("ram_mb") is not None or g["steam"].get("storage_mb") is not None),
        "ram_4plus": sum(1 for g in steam_games if (g["steam"].get("ram_mb") or 0) >= 4096),
        "ram_le_2": sum(1 for g in steam_games if (g["steam"].get("ram_mb") or 0) <= 2048),
        "ko_support": sum(1 for g in steam_games if g["steam"].get("ko")),
        "ko_missing": sum(1 for g in steam_games if not g["steam"].get("ko")),
        "all_six": sum(1 for g in games if g["models_mentions"] == len(panel)),
        "pass": {p["id"]: count_verdict(p["id"], "pass") for p in PRESETS},
        "fail_ram": {p["id"]: count_verdict(p["id"], "fail_ram") for p in PRESETS},
        "fail_storage": {p["id"]: count_verdict(p["id"], "fail_storage") for p in PRESETS},
        "fail_both": {p["id"]: count_verdict(p["id"], "fail_both") for p in PRESETS},
        "top10_pass_4gb": sum(1 for g in games if g["mention_order"] <= 10 and passes("4gb", g)),
        "top10_pass_8gb": sum(1 for g in games if g["mention_order"] <= 10 and passes("8gb", g)),
        "top10_total": 10,
        "discount_count": len(disc),
        "discount_pass8": sum(1 for g in disc if passes("8gb", g)),
        "discount_pass8_sum": sum((g["steam"].get("price_now") or 0) for g in disc if passes("8gb", g)),
        "free_count": sum(1 for g in steam_games if g["steam"].get("is_free")),
        "coop_count": sum(1 for g in steam_games if g["steam"].get("coop")),
        "steam_games": [g["name"] for g in steam_games],
    }

    out = {
        "meta": {
            "fetched_at": meta.get("fetched_at"),
            "stale": bool(meta.get("stale")),
            "stale_reason": meta.get("stale_reason"),
            "week_start": meta.get("week_start"),
            "previous_week": meta.get("previous_week"),
            "edition": meta.get("edition"),
            "methodology_version": meta.get("methodology_version"),
            "api_version": meta.get("api_version"),
            "panel": panel,
            "low_spec_slug": low_slug,
            "category_key": meta.get("category_key", "content-gaming-pc"),
            "steam_fetched_at": meta.get("steam_fetched_at"),
            "questions_count": len(questions_out),
            "entities_total": meta.get("entities_total"),
        },
        "default": DEFAULT,
        "presets": PRESETS,
        "category": {
            "key": category.get("category", {}).get("key") or meta.get("category_key"),
            "name_ko": category.get("category", {}).get("name_ko") or "PC 게임",
            "name_en": category.get("category", {}).get("name_en") or "PC Games",
            "brands": category.get("category", {}).get("brands"),
            "questions": category.get("category", {}).get("questions"),
            "weeks_measured": category.get("rollup", {}).get("weeks_measured") if isinstance(category.get("rollup"), dict) else None,
            "latest_week": category.get("rollup", {}).get("latest_week") if isinstance(category.get("rollup"), dict) else None,
            "genrank_url": "https://www.genrank.com/ko-kr/c/content-gaming-pc",
            "rankings": cat_rows,
        },
        "questions": questions_out,
        "games": games,
        "facts": facts,
    }
    OUT.write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    print("site_data.json:", OUT.stat().st_size, "bytes; games", len(games), "questions", len(questions_out))
    print(json.dumps(facts, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
