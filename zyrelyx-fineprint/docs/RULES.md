# Fineprint Rulebook (14 rules) — sources and rationale

> **Disclaimer:** Fineprint is an informational contract-review tool, not a law firm and not legal advice. Rules are heuristic benchmarks drawn from public regulator guidance and common creator-industry practice; they do not create rights or predict legal outcomes. Checked 2026-12-21. Laws and market norms change — verify before relying on any clause.

## Secondary sources

| Short name | Source | URL |
|---|---|---|
| FTC Endorsement Guides | US FTC, *Guides Concerning the Use of Endorsements and Testimonials in Advertising*, 16 CFR Part 255 | <https://www.ecfr.gov/current/title-16/chapter-I/subchapter-B/part-255> |
| FTC Disclosures 101 | US FTC, *Disclosures 101 for Social Media Influencers* | <https://www.ftc.gov/business-guidance/resources/disclosures-101-social-media-influencers> |
| KFTC Guidelines | Korea Fair Trade Commission, 「추천·보증 등에 관한 표시·광고 심사지침」 | <https://www.law.go.kr/행정규칙/추천·보증등에관한표시광고심사지침> |
| Industry benchmark | Published creator-contract checklists and rate-card guidance (Influencer Marketing Hub creator contract terms; Creator Wizard sponsorship checklist), accessed 2026-12-21 | — |

These are secondary references for heuristics, not full legal texts reproduced here. The FTC and KFTC materials are the primary sources for R11 (advertising disclosure) and also underscore that **the brand shares responsibility** for disclosure.

## Rules

| ID | Clause pattern | Default severity | Redline summary (EN) | Redline summary (KO) |
|---|---|---|---|---|
| **R01** | Usage rights with no time limit ("perpetual", "in perpetuity", "irrevocable") or rights mentioned without a term | high | Limit license to 12 months from first posting on listed channels; renewal by written agreement + separate fee | 사용권을 최초 게시일부터 12개월, 명시 채널로 한정. 갱신은 서면 합의와 별도 사용료 |
| **R02** | Brand may run paid ads / boost / Spark Ads / whitelisting without extra compensation | high | Prior written request + additional license fee for a bounded term and cap | 사전 서면 요청 + 기간·한도가 정해진 추가 사용료 |
| **R03** | Unlimited edit / repurpose / repost / compilation / internal training / third-party use | medium | Limit secondary use to brand-owned organic channels for 12 months; no resale or sublicense | 2차 이용은 12개월간 브랜드 자체 유기 채널 한정, 제3자 판매·재라이선스 금지 |
| **R04** | Exclusivity longer than 90 days, or covering a whole category / “any other” brand | high | 30 days, named direct competitors only; other partnerships remain permitted | 독점은 30일·명시된 경쟁 브랜드로 한정, 그 외 협업 허용 |
| **R05** | Payment net-60/90, vague payment trigger (internal verification, sole discretion), no deadline, or conflicting net terms | high | 50% on signature, 50% within 30 days of invoice; invoice may be issued on posting | 서명 시 50%, 잔금은 인보이스일로부터 30일 내; 게시 직후 인보이스 가능 |
| **R06** | No late fee/interest clause, or explicitly zero | medium | 1.5% monthly (or statutory maximum) interest from the due date | 지급기한 다음 날부터 월 1.5%(또는 법정 최고) 지연이자 |
| **R07** | No cancellation fee (kill fee), or below 25% | medium | 25% after kickoff, 50% after draft, 100% after approval | 착수 후 25%, 초안 후 50%, 승인 후 100% 지급 |
| **R08** | Unlimited revisions or no revision cap stated | medium | Up to 2 rounds within brief; extra rounds billed | 브리프 범위 내 2회, 추가는 유료 |
| **R09** | No approval turnaround, or no schedule extension when brand feedback/product is late | medium | Brand approves within 3 business days; each day of delay extends the posting deadline | 브랜드 3영업일 내 승인, 지연일만큼 게시일 연장 |
| **R10** | Automatic renewal / auto-extension | medium | Delete auto-renewal; renew only by written agreement | 자동 갱신 삭제, 서면 합의로만 갱신 |
| **R11** | No advertising-disclosure clause, or weak placement (caption/hashtag/end only) | high | Clear conspicuous disclosure (platform label / on-screen / first line); brand may not request concealment; cite FTC 16 CFR 255 & KFTC guidelines | 첫 줄·화면 표시·플랫폼 라벨 등 명확한 표시, 삭제·은폐 요구 금지, FTC·공정위 지침 준수 |
| **R12** | Brand may demand deletion/removal of posted content at any time or for any reason | medium | Removal only for legal/platform reasons with 7 days’ written notice; strategy-change takedown requires 50% kill fee | 법령·정책 위반 사유 시 7일 전 서면 통지, 전략 변경 삭제는 킬피 50% |
| **R13** | No extension clause when product, assets or approvals arrive late from the brand | low | All deadlines extend by the number of business days the brand is late | 브랜드 제공 지연 영업일수만큼 모든 기한 자동 연장 |
| **R14** | Creator indemnifies brand for “any and all” claims without cap, one-way perpetual confidentiality | medium | Mutual indemnity capped at fees paid, no indirect damages; confidentiality mutual for 2 years | 면책은 상호·총 수수료 한도, 간접손해 제외; 비밀유지는 상호·2년 |

## How each rule is detected

- **Structured fields first** (from INTAKE): e.g. R01 reads `usage_rights.term.value.kind`; R04 reads `exclusivity.term.months` and `category`; R06 reads `governing.late_fee_pct`; R07 reads `termination.kill_fee_pct`; R08 reads `deadlines.revisions`.
- **Absence rules** (R06, R07, R08, R09, R11, R13): trigger when the field is `missing` (or zero/too low). Findings state `basis: "absence"`, which the Auditor only accepts for these rules.
- **Clause findings** must attach verified evidence spans. If the Auditor cannot verify a quote, the evidence is dropped and, if nothing verified remains, the finding itself is removed.
- Thresholds (R04 > 3 months or broad category, R05 ≥ 60 days or vague/conflicting trigger, R07 < 25%, R01 > 24 months) are heuristics aligned to the market benchmarks in `data/benchmarks.json`.

## Notes on disclosure (R11)

FTC 16 CFR Part 255 requires endorsements to be disclosed clearly and conspicuously; FTC *Disclosures 101* warns that buried hashtags or “#sp” are insufficient. Korea's KFTC Recommendation/Endorsement Guidelines likewise require that consumers recognize a paid relationship, and place obligations on both advertiser and endorser. Fineprint therefore flags both a missing clause and a weak placement such as caption-only or hashtag-only wording, and its redline explicitly states the brand may not ask the creator to hide or delete disclosure.
