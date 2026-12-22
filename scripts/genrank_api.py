#!/usr/bin/env python3
"""GenRank.com API v2 클라이언트 (서버/빌드 전용).

- API 키는 환경변수 GENRANK_API_KEY 에서만 읽는다. 저장소·화면·로그에 쓰지 않는다.
- 응답은 data/genrank/ 아래에 JSON 으로 저장하고, ETag 로 304 를 재사용한다.
- 429(Retry-After) / 503 / 타임아웃은 문서의 지침대로 기다렸다가 재시도한다.
- 분당 한도(개발 트랙 30건)를 넘지 않도록 요청 간 최소 간격을 둔다.
"""
from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data" / "genrank"
API_BASE = "https://www.genrank.com/api/v2"
KST = timezone(timedelta(hours=9))

MIN_INTERVAL_SEC = 2.2   # 60 / 2.2 ≈ 27 req/min (한도 30/min)
TIMEOUT_SEC = 30
MAX_RETRIES = 4


class GenRankError(Exception):
    pass


def now_kst() -> str:
    return datetime.now(KST).strftime("%Y-%m-%d %H:%M:%S KST")


class GenRankClient:
    def __init__(self, data_dir: Path = DATA_DIR):
        self.data_dir = data_dir
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.key = os.environ.get("GENRANK_API_KEY", "")
        if not self.key:
            raise GenRankError(
                "GENRANK_API_KEY 환경변수가 없습니다. API 키는 금고(GENRANK_API_KEY)나 "
                "GitHub Actions secret 에만 두고, 저장소 파일에는 쓰지 마세요."
            )
        self.state_path = self.data_dir / "_http_state.json"
        self.state = self._load_state()
        self._last_request_at = 0.0

    def _load_state(self) -> dict:
        if self.state_path.exists():
            try:
                return json.loads(self.state_path.read_text(encoding="utf-8"))
            except Exception:
                pass
        return {"etags": {}, "last_quota": {}, "requests_total": 0}

    def _save_state(self) -> None:
        self.state_path.write_text(json.dumps(self.state, ensure_ascii=False, indent=1), encoding="utf-8")

    def _throttle(self) -> None:
        wait = MIN_INTERVAL_SEC - (time.monotonic() - self._last_request_at)
        if wait > 0:
            time.sleep(wait)

    def get(self, path: str, cache_name: str | None = None) -> dict:
        """GET path (예: 'categories?language=ko'). cache_name 이 있으면 ETag 캐시·저장을 쓴다."""
        safe_path = urllib.parse.quote(path, safe="/%:@!$&'()*+,;=-._~?=")
        url = f"{API_BASE}/{safe_path}"
        cache_file = self.data_dir / f"{cache_name}.json" if cache_name else None
        etag = self.state["etags"].get(cache_name) if cache_name else None

        last_err: Exception | None = None
        for attempt in range(1, MAX_RETRIES + 1):
            self._throttle()
            headers = {
                "Authorization": f"Bearer {self.key}",
                "Accept": "application/json",
                "User-Agent": "genrank-lowspec-clinic-build/1.0 (contest dev track)",
            }
            if etag:
                headers["If-None-Match"] = etag
            req = urllib.request.Request(url, headers=headers)
            try:
                with urllib.request.urlopen(req, timeout=TIMEOUT_SEC) as resp:
                    self._last_request_at = time.monotonic()
                    body = resp.read()
                    data = json.loads(body.decode("utf-8"))
                    if cache_file:
                        cache_file.parent.mkdir(parents=True, exist_ok=True)
                        cache_file.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
                        new_etag = resp.headers.get("ETag")
                        if new_etag:
                            self.state["etags"][cache_name] = new_etag
                    self._note_quota(resp.headers)
                    self.state["requests_total"] = self.state.get("requests_total", 0) + 1
                    self._save_state()
                    return data
            except urllib.error.HTTPError as e:
                self._last_request_at = time.monotonic()
                code = e.code
                retry_after = e.headers.get("Retry-After") if e.headers else None
                if code == 304 and cache_file and cache_file.exists():
                    return json.loads(cache_file.read_text(encoding="utf-8"))
                try:
                    err_body = e.read().decode("utf-8", "replace")[:300]
                except Exception:
                    err_body = ""
                if code in (429, 503, 500, 502, 504) and attempt < MAX_RETRIES:
                    wait = float(retry_after) if retry_after else min(60, 5 * attempt)
                    wait = min(wait, 90)
                    time.sleep(wait + 0.5)
                    last_err = GenRankError(f"HTTP {code} on {path}: {err_body}")
                    continue
                raise GenRankError(f"HTTP {code} on {path}: {err_body}") from e
            except (urllib.error.URLError, TimeoutError, OSError) as e:
                self._last_request_at = time.monotonic()
                last_err = e
                if attempt < MAX_RETRIES:
                    time.sleep(min(30, 4 * attempt))
                    continue
                raise GenRankError(f"network error on {path}: {e}") from e
        raise GenRankError(str(last_err))

    def _note_quota(self, headers) -> None:
        def g(name):
            return headers.get(name) if headers else None

        self.state["last_quota"] = {
            "at": now_kst(),
            "limit_per_min": g("X-RateLimit-Limit"),
            "remaining_min": g("X-RateLimit-Remaining"),
            "quota_day_limit": g("X-Quota-Limit"),
            "quota_day_remaining": g("X-Quota-Remaining"),
            "quota_month_limit": g("X-Quota-Month-Limit"),
            "quota_month_remaining": g("X-Quota-Month-Remaining"),
        }
