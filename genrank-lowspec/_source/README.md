# 저사양 게임 검진소 — Low-Spec Game Clinic

**GenRank.com AI 6곳이 "저사양 노트북에서도 돌아가는 게임"으로 추천한 52개를, 스팀 상점의 실제 최소 사양·한국어 지원·가격과 대조해 내 노트북에서 돌아가는 게임만 골라 주는 정적 웹 도구.**

- 배포 주소: `https://trustdoggy.github.io/Ai-ti/genrank-lowspec/` (GitHub Pages · 공개 소스 이 저장소 브랜치 `genrank-lowspec`, 배포 저장소 `trustdoggy/Ai-ti` gh-pages 브랜치 `genrank-lowspec/`)
- 시연 영상 (67초, 1080p): https://youtu.be/8qApgMuIILU (PET뮤직 YouTube, 공개 · 2026-12-22 게시)
- 출품: GenRank.com 제1회 개발·영상 공모전 2027 **개발 트랙** (참가 번호 `0117`, 2026-12-22 제출)
- 제출 결과: **예선 통과(공개됨) · AI 심사위원 1차 62.0 / 80** (`제출결과_개발트랙.md`)
- 측정: GenRank.com API v2 · 방법론 v7.2 · 에디션 **2026-52** · **2026-12-20 측정** · AI 6곳
- 스팀 상점 조회: 2026-12-22 (매주 자동 갱신)
- 데이터 출처: **GenRank.com** (https://www.genrank.com) · 스팀 상점 공개 정보

---

## 심사위원 확인용 — 코드·실행·GenRank API 호출 위치

| 무엇 | 어디 |
|---|---|
| **GenRank.com API 호출 코드** | `scripts/genrank_api.py` — `Authorization: Bearer $GENRANK_API_KEY` 로 `GET https://www.genrank.com/api/v2{path}` 호출 (ETag/304, 429·503 재시도, 간격 제한). 실제 호출 순서는 `scripts/fetch_all.py`: `/categories/content-gaming-pc/questions` → `/questions/gaming-pc-best-general-5/results` → `/questions/{slug}/results` → `/entities/{slug}/overview` → `/categories/content-gaming-pc/rankings` → `/runs` → `/models` → `/methodology` |
| **응답 저장·갱신** | `scripts/fetch_all.py`가 응답을 `data/genrank/*.json` 스냅샷으로 저장(ETag 재사용). 매주 월요일 06:00 KST에 다시 읽어 갱신하는 워크플로 `.github/workflows/pages.yml` (수동 `workflow_dispatch`·`scripts/deploy_aiti.py`) |
| **화면 데이터 만들기** | `scripts/derive_data.py` → `data/site_data.json`, `scripts/build_site.py` → `site/` 정적 HTML 66장. **화면(브라우저)은 정적 파일만 읽고 서버 호출·API 키가 없습니다** |
| **실행 방법** | 로컬 보기: `python3 -m http.server 8765 --directory site` → `http://localhost:8765/` · 데이터부터 다시 만들기: `GENRANK_API_KEY=… python3 scripts/fetch_all.py` → `python3 scripts/derive_data.py` → `python3 scripts/build_site.py` → `python3 scripts/validate.py` (Playwright 검사 포함) |
| **검증 결과** | `validation_report.json` — 정적 66장·내부 링크·키 노출 0 + 브라우저 검사 16개 통과(`all_ok: true`), 모바일 390px 가로 넘침 0(스크린샷 `screenshots/20~25`) |
| **API를 실제로 쓴 증거** | `data/genrank/` 스냅샷(질문 7·엔티티 52·카테고리·runs·models·methodology — 모두 GenRank.com API v2 실응답) · `data/genrank/_fetch_meta.json`(2026-12-22 09:10 KST 수집, 에디션 2026-52, 방법론 v7.2) · `data/genrank/steam/` 39개 스팀 응답 |

---

## 한눈에

| | |
|---|---|
| 누가 언제 | 겨울방학·연말에 오래된 노트북으로 뭘 할지 찾는 사람, 스팀 세일을 보며 "내 노트북에서 돌아가나?" 하고 망설이는 순간 |
| 첫 화면 | 내 노트북 사양(메모리·저장 공간·예산·한국어·협동)을 고르면 바로 "돌아가는 게임 N개"가 나오는 검진기 |
| 핵심 데이터 | GenRank.com 질문 `gaming-pc-best-general-5`의 AI 6곳 × 최근 4주 = 24회 응답에서 게임 이름이 나온 횟수 + 스팀 상점 최소 사양·가격·한국어·협동 |
| 이 서비스에서만 알 수 있는 것 | AI가 "저사양"이라고 꼽은 52개 중 스팀에서 사양을 확인한 39개, **4GB 노트북에서는 5개가 부적합**, **39개 중 10개는 한국어 미지원**, 34개가 할인 중 |
| 바로 이어 하는 행동 | 조건에 맞는 게임의 스팀 상점 바로가기 · 게임별 검진표 · 장바구니 총액 확인 · 공유용 URL |
| 다시 올 이유 | 매주 월요일 GenRank 순위와 스팀 가격이 자동 갱신. 세일·사양은 바뀝니다 |

스크린샷: `screenshots/01-home-desktop-viewport.png` · `02-home-desktop-full.png` · `06-question-desktop.png` · `08-game-stardew-desktop.png` · `12-category-desktop.png` · `13-spec-4gb-desktop.png` · `14-about-desktop.png` · `20-home-mobile-viewport.png` · `21-home-mobile-full.png` · `23-game-mobile-full.png` · `24-question-mobile-full.png`

---

## 이번 주 검진에서 나온 것 (2026-52 · 2026-12-20 측정, 스팀 2026-12-22 조회)

- '저사양 노트북에서도 돌아가는 게임 추천해 줘' 질문의 4주 응답에서 이름이 나온 게임은 **52개**(상위 5개는 AI 6곳 모두가 언급: Stardew Valley 22/24, Terraria 21/24, 슬레이 더 스파이어 20/24, Vampire Survivors 17/24, 발라트로 14/24).
- 이 중 스팀 상점에서 단일 앱으로 확인된 게임은 **39개**. 나머지 13개는 라이엇·배틀넷·자체 런처(4개), 시리즈 이름(6개), 스팀에서 대표작 특정 불가(3개).
- 스팀 최소 사양 기준 **4GB·저장 30GB 노트북: 34개 합격 / 5개 부적합** (데이브 더 다이버·Skyrim·배트맨: 아캄 나이트·GTA: San Andreas·팩토리오 — 최소 6~8GB 메모리 또는 45GB 저장 공간 요구). **8GB·30GB: 38개 합격 / 1개 부적합**(배트맨: 아캄 나이트 45GB).
- 한국어 공식 지원 **29개 / 미지원 10개** (발라트로·언더테일·Celeste·Hotline Miami·FTL·배트맨 아캄 시리즈·Skyrim 등 — AI는 "저사양"이라고만 말하지 한국어 지원 여부는 알려 주지 않음).
- 스팀 겨울 할인 기준 **34개 할인 중**, 8GB·30GB 통과 게임 33개를 다 사면 **₩236,210**.
- 최소 메모리 4GB 이상을 요구하는 게임 12개, 2GB 이하 26개. 저장 공간이 스팀에 적히지 않은 게임 4개(어몽어스·OpenTTD·Portal·Day of Defeat: Source)는 메모리만으로 판정.

숫자는 모두 `data/site_data.json`의 `facts`와 `games`에서 계산되며, 하드코딩하지 않았습니다.

---

## 사이트 구성 (정적 HTML 66장)

| 주소 | 내용 |
|---|---|
| `/` | 검진기. 기본값(8GB·30GB·전체)으로 서버 렌더된 52개 목록 + 클라이언트 필터/정렬/검색(URL 쿼리 동기화) |
| `/q/<slug>/` (7장) | PC 게임 질문 7개. 4주 24회 언급 기준 상위 20개 + AI 6곳의 실제 답변 원문(`<details>`) |
| `/c/content-gaming-pc/` | PC 게임 카테고리 공식 순위 상위 40개(점수·지난주 대비) + 질문 링크 |
| `/g/<slug>/` (52장) | 게임별 검진표: 4·8·16GB 판정, 스팀 최소 사양 원문, 가격·한국어·협동, AI별 언급, 함께 언급된 게임, GenRank.com 원문 링크 |
| `/spec/4gb/` · `/spec/8gb/` · `/spec/16gb/` | 사양별 결과 페이지(정적, 검색 노출용) |
| `/about/` | 방법·출처·갱신 구조·한계·라이선스 |
| `/404.html`, `sitemap.xml`, `robots.txt`, `llms.txt`, `og/*.png`(65장) | 검색·공유용 |

모든 페이지에 고유 `title`·`meta description`·`canonical`·`og:image`(1200×630 PNG)가 있고, `noindex` 없음. `sitemap.xml` 65개 URL. JSON-LD(WebApplication/FAQPage/WebPage/BreadcrumbList) 포함.

---

## 쓰는 GenRank.com API (v2)

기준 주소 `https://www.genrank.com/api/v2` · 인증 `Authorization: Bearer $GENRANK_API_KEY` · `language=ko`

| 경로 | 쓰는 곳 |
|---|---|
| `GET /categories/content-gaming-pc/questions?language=ko` | PC 게임 질문 7개 목록 |
| `GET /questions/gaming-pc-best-general-5/results?language=ko` | 저사양 질문: AI 6곳 답변 원문, 게임 이름 52개, 4주 셀(언급 횟수) |
| `GET /questions/{slug}/results?language=ko` | 나머지 PC 게임 질문 6개 |
| `GET /entities/{slug}/overview?language=ko` | 게임 설명·카테고리 순위·AI별 언급·함께 언급된 게임·인용 출처 |
| `GET /categories/content-gaming-pc/rankings?language=ko&limit=100` | PC 게임 카테고리 공식 순위 |
| `GET /runs?language=ko&weeks=4` | 최신 완료 측정 주(2026-12-20) 확인 |
| `GET /models?language=ko` | 현재 측정 패널 6곳과 가중치 |
| `GET /methodology?language=ko` | 방법론 버전(7.2) |

스팀 정보(키 불필요): `https://store.steampowered.com/api/appdetails?appids={appid}&cc=KR&l=korean` — 최소 사양 원문·한국어 지원·가격·할인·출시일·협동 여부.

원문 문서 사본: `docs/genrank-api-v2.md`. 응답 원본 스냅샷: `data/genrank/**`.

### 언급 횟수를 세는 법 (GenRank.com 응답 그대로)

- 현재 패널 6곳 × 최근 4주 = **24회** 응답이 한 게임의 표본입니다.
- 각 AI의 4주 셀(`cells_4w`)에서 `mentions`를 더해 **N/24회**를 만들고, 한 번이라도 이름이 나온 AI 수를 **N/6곳**으로 셉니다. GenRank.com 질문 페이지의 "22/24" 표기와 같은 값입니다.
- 정렬은 언급 횟수 → 언급한 AI 수 → 평균 순위 순이며, 공식 점수 순위와 다를 수 있어 “공식 순위 보기(GenRank.com)” 링크를 함께 둡니다.

### 판정 규칙

1. 스팀 상점 '최소 사양' 원문에서 `메모리`와 `저장 공간`을 읽어 MB로 환산합니다(한국어·영어 표기 모두, "1GB(XP)/2GB"처럼 두 값이 있으면 큰 값 사용).
2. 내 메모리·저장 공간이 모두 최소값 이상이면 **합격**, 모자라면 **부적합(메모리 부족 / 저장 공간 부족)**.
3. 그래픽 카드·CPU는 자동 판정하지 않고 스팀 최소 사양 **원문 전체**를 검진표에 그대로 보여 줍니다.
4. 스팀 밖 게임(라이엇 런처·배틀넷·자체 런처), 시리즈 이름, 스팀에서 특정하지 못한 게임은 **스팀 밖 / 시리즈 / 확인 불가**로 점수를 매기지 않습니다.

---

## 갱신 구조 · 안정성

- **API 키는 저장소·화면·브라우저에 없습니다.** 로컬에서는 금고(GENRANK_API_KEY 환경변수)로만, 자동 갱신에서는 GitHub Actions secret `GENRANK_API_KEY`로만 씁니다. `site/` 결과물 전체를 검사해 `grk_` 문자열이 0건임을 빌드가 확인합니다.
- **주간 자동 갱신**: `.github/workflows/pages.yml` — 매주 월요일 06:00 KST(일 21:00 UTC) `fetch_all.py → derive_data.py → build_site.py` 후 `data/genrank`·`site`를 커밋하고 GitHub Pages에 배포. `push`와 `workflow_dispatch`에서도 실행.
- **ETag/304 재사용**, 429(`Retry-After`)·503·타임아웃 시 문서 지침대로 대기 후 재시도(최대 4회), 요청 간 2.2초 간격(분당 30건 한도 준수). 개발 트랙 계정 한도: 분당 30 / 하루 1,000 / 한 달 10,000건(일요일은 기본 한도).
- **실패해도 지난주 스냅샷 유지**: 갱신 실패 시 `_fetch_meta.json`에 `stale: true`를 남기고, 모든 페이지 상단에 "지난 측정 기준" 안내 띠를 띄웁니다.
- **화면 상태**: 빈 결과 안내 + 조건 되돌리기 버튼(검색어 포함), 데이터 파싱 실패 시 오류 배너, 404 페이지. 개인정보·쿠키·추적 없음. 서버 호출 없는 정적 사이트라 새벽 트래픽에도 안 끊깁니다.
- **검증**: `python3 scripts/validate.py` — 정적 검사(66장의 title/description/canonical/og/h1/JSON-LD/내부 링크/키 노출/sitemap)와 Playwright 브라우저 검사(요약 숫자가 Python 계산과 일치하는지, 필터·정렬·검색·URL 동기화·빈 결과·모바일 390px 가로 넘침 0) — **all_ok: true** (`validation_report.json`).

---

## 로컬에서 실행

```bash
# 1) 데이터: GenRank.com API 키는 환경변수(금고)로만
GENRANK_API_KEY=... python3 scripts/fetch_all.py     # 이미 받아 둔 스냅샷이 있으면 ETag 304 로 건너뜀
python3 scripts/derive_data.py                        # data/site_data.json
python3 scripts/build_site.py                         # site/ (HTML 66 + og 65)
# 2) 미리보기
python3 -m http.server 8765 --directory site
# 3) 검증 · 스크린샷 (Playwright Chromium 필요)
python3 scripts/validate.py
python3 scripts/screenshot.py                         # screenshots/
```

- 로컬 키 없이 화면만 다시 만들려면: `python3 scripts/derive_data.py && python3 scripts/build_site.py` (저장된 `data/genrank` 사용).
- 2027-01-19 이후 키 한도가 기본(분당 10/하루 100/한 달 1,000)으로 돌아가면 `fetch_all.py`의 `MIN_INTERVAL_SEC`을 6.2초 이상으로 늘리세요(요청 수 주당 ~65건).

## 저장소 구조

```
.
├─ README.md · 기획안.md · 보고_요약.md · validation_report.json
├─ .github/workflows/pages.yml     # 주간 갱신 + GitHub Pages 배포
├─ scripts/
│  ├─ genrank_api.py                # API v2 클라이언트 (ETag, 재시도, 간격 제한)
│  ├─ fetch_all.py                  # GenRank + 스팀 수집 → data/genrank/
│  ├─ derive_data.py                # site_data.json (통계·판정·발견 숫자)
│  ├─ build_site.py                 # HTML·sitemap·OG 이미지 생성
│  ├─ validate.py · screenshot.py   # 검증 · 캡처
│  └─ fonts/*.ttf                   # OG 이미지용(사이트는 woff2)
├─ data/
│  ├─ steam_map.json                # 게임(52) ↔ 스팀 앱 수동 확인 매핑
│  ├─ site_data.json                # 화면용 파생 데이터
│  └─ genrank/                      # API 응답 스냅샷 + 스팀 정규화(39) + _fetch_meta.json
├─ site/                            # 정적 산출물 (= GitHub Pages 루트)
├─ screenshots/                     # 데스크톱·모바일 캡처 20장
└─ docs/genrank-api-v2.md           # API 문서 사본
```

## 디자인 메모

- **한 테마: "검진 성적표"** — 따뜻한 종이(#F2EDDC), 잉크 블랙(#12140E), 형광 라임(#C8F53F), 오렌지(#FF5B1F), 빨강(#D52B1E). 그라데이션·유리 상자·이모지·좌측 색 띠 카드·카드 격자 없음.
- **글꼴**: Black Han Sans(제목) + IBM Plex Sans KR(본문) + Space Mono(숫자·라벨). 모두 SIL OFL 1.1, `site/assets/fonts/OFL-*.txt` 동봉.
- **정보 순서**: 첫 화면 한 줄 제목 → 사양 선택 → 결론 숫자 → 발견 → 52개 목록. 검진표 도장(합격=라임, 부적합=빨강, 확인 불가=점선)과 두꺼운 괘선으로 목록을 만듦.
- 모바일 390px: 0px 가로 넘침, 터치 42px 이상, 사양 chips·목록 재배치 확인.

## AI 도구 사용 범위 · 라이선스

- 기획·코드·문구·화면 작성에 Anthropic Claude 기반 개인 비서(Pickle)를 사용했습니다. 데이터·수치는 전부 GenRank.com API v2와 스팀 상점 공개 정보의 실제 응답이며 지어낸 값은 없습니다.
- 외부 JS 라이브러리·광고·추적 도구 없음. 글꼴은 Black Han Sans · IBM Plex Sans KR · Space Mono · Archivo Black (SIL OFL 1.1).
- 스팀 상점 데이터는 Valve의 공개 상점 API 응답이며, 이 서비스는 Valve Corporation과 무관합니다. GenRank.com 데이터는 출처를 표기(데이터 출처: GenRank.com)해 사용했습니다. AI 추천 순위는 품질·판매 순위가 아닙니다.
- 이 서비스는 GenRank.com 공모전 개발 트랙 출품작이며 GenRank.com의 보증을 받지 않습니다.

## 알려진 한계

- 스팀 '최소 사양'은 개발사 기재값이며 실제 체감 성능은 CPU·GPU·해상도에 따라 다릅니다(특히 내장 그래픽).
- 가격·할인은 조회 시점(2026-12-22) 기준이며 수시로 변동합니다.
- 질문 하나의 4주 표본은 24회로 작습니다. 질문별 수치는 흐름으로 보고 판단은 게임별 GenRank.com 원문 페이지에서 확인하세요.
- 스팀에 저장 공간이 적히지 않은 4개 게임은 메모리만으로 판정합니다.
