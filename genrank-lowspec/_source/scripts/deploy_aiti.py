#!/usr/bin/env python3
"""site/ 와 소스를 trustdoggy/Ai-ti gh-pages 브랜치의 genrank-lowspec/ 폴더로 배포(동기화)한다.

배포 구조:
  genrank-lowspec/           ← 배포되는 정적 사이트(site/ 내용)
  genrank-lowspec/_source/   ← 소스(scripts·data·docs·screenshots·문서 등, site 제외)

사용: python3 scripts/deploy_aiti.py ["커밋 메시지"]
"""
from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CLONE = Path("/workspace/tmp/ai-ti-clone")
REPO = "https://github.com/trustdoggy/Ai-ti.git"
TARGET = "genrank-lowspec"
EXCLUDE_DIRS = {".git", "site", "video", "__pycache__", "tmp_preview", ".pytest_cache"}
EXCLUDE_SUFFIX = {".pyc", ".pyo", ".mp4", ".wav", ".m4a", ".mp3"}
EXCLUDE_FILES = {"썸네일_1280x720.jpg", "썸네일_대안_1280x720.jpg"}


def run(cmd, cwd=None, check=True):
    r = subprocess.run(cmd, cwd=cwd, text=True, capture_output=True)
    if check and r.returncode != 0:
        print("CMD FAILED:", " ".join(cmd))
        print(r.stdout[-2000:])
        print(r.stderr[-2000:])
        raise SystemExit(1)
    return r


def ignore(dir_path, names):
    out = []
    for n in names:
        p = Path(dir_path) / n
        if n in EXCLUDE_DIRS:
            out.append(n)
        elif p.is_file() and (p.suffix in EXCLUDE_SUFFIX or n in EXCLUDE_FILES):
            out.append(n)
    return out


def main():
    msg = sys.argv[1] if len(sys.argv) > 1 else "chore: genrank-lowspec refresh"
    site = ROOT / "site"
    if not (site / "index.html").exists():
        raise SystemExit("site/ 가 없습니다. 먼저 build_site.py 를 실행하세요.")

    if not CLONE.exists():
        run(["git", "clone", "-q", "--branch", "gh-pages", "--single-branch", REPO, str(CLONE)])
    else:
        run(["git", "fetch", "-q", "origin", "gh-pages"], cwd=CLONE)
    # 항상 gh-pages 브랜치에 커밋이 쌓이도록 체크아웃을 강제한다(다른 브랜치에 커밋이 생겨 push가 no-op 되는 사고 방지)
    run(["git", "checkout", "-q", "-B", "gh-pages", "origin/gh-pages"], cwd=CLONE)
    run(["git", "reset", "-q", "--hard", "origin/gh-pages"], cwd=CLONE)

    dst = CLONE / TARGET
    if dst.exists():
        shutil.rmtree(dst)
    dst.mkdir(parents=True)

    # 1) 배포 사이트 → 폴더 루트
    for item in site.iterdir():
        if item.name in {"_source"}:
            continue
        if item.is_dir():
            shutil.copytree(item, dst / item.name)
        else:
            shutil.copy2(item, dst / item.name)
    # 2) 소스 → _source
    shutil.copytree(ROOT, dst / "_source", ignore=ignore)

    st = run(["git", "status", "--porcelain"], cwd=CLONE).stdout.strip()
    if not st:
        print("변경 없음")
        return
    run(["git", "add", "-A"], cwd=CLONE)
    run(["git", "-c", "user.name=trustdoggy", "-c", "user.email=123trustdoggy@gmail.com",
         "commit", "-q", "-m", msg], cwd=CLONE)
    run(["git", "push", "-q", "origin", "gh-pages"], cwd=CLONE)
    sha = run(["git", "rev-parse", "HEAD"], cwd=CLONE).stdout.strip()
    remote = run(["git", "ls-remote", "origin", "gh-pages"], cwd=CLONE).stdout.split()[0]
    if remote != sha:
        print("WARNING: remote gh-pages", remote, "!= local", sha)
        raise SystemExit(2)
    print("pushed", sha)
    print("commit url: https://github.com/trustdoggy/Ai-ti/commit/" + sha)


if __name__ == "__main__":
    main()
