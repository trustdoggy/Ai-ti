#!/usr/bin/env python3
"""주간 갱신 실행기 — 매주 월요일 06:00 KST(일요일 밤~월요일 새벽 GenRank.com 주간 측정 완료 후).

순서: GenRank.com API v2 + 스팀 공개 API 재수집 → 파생 데이터 → 정적 사이트 빌드 → 검증 → 배포(Ai-ti gh-pages).

환경변수
  GENRANK_API_KEY  금고 named secret (셸에서 $GENRANK_API_KEY 로 이름을 읽을 때만 주입됨. 값은 출력·파일·커밋에 남기지 않는다)
  SITE_URL         기본 https://trustdoggy.github.io/Ai-ti/genrank-lowspec

실행
  python3 scripts/refresh_weekly.py            # 전체(수집 포함)
  python3 scripts/refresh_weekly.py --offline  # 저장된 스냅샷으로 파생·빌드·검증·배포만
"""
from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE_URL = os.environ.get("SITE_URL", "https://trustdoggy.github.io/Ai-ti/genrank-lowspec").rstrip("/")
OFFLINE = "--offline" in sys.argv


def run(cmd: list[str]) -> None:
    print("$", " ".join(cmd), flush=True)
    subprocess.run(cmd, cwd=ROOT, env=env, check=True)


env = dict(os.environ)
env["SITE_URL"] = SITE_URL

if not OFFLINE:
    if not env.get("GENRANK_API_KEY"):
        sys.exit("GENRANK_API_KEY 환경변수가 필요합니다 (금고 named secret).")
    run([sys.executable, str(ROOT / "scripts" / "fetch_all.py")])

run([sys.executable, str(ROOT / "scripts" / "derive_data.py")])
run([sys.executable, str(ROOT / "scripts" / "build_site.py")])
run([sys.executable, str(ROOT / "scripts" / "validate.py")])
run([sys.executable, str(ROOT / "scripts" / "deploy_aiti.py"),
     "chore: genrank-lowspec weekly refresh " + __import__("datetime").date.today().isoformat()])
print("주간 갱신 완료:", SITE_URL)
