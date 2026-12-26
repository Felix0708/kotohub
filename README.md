# Kerno — Decision-Centric Operational Ontology Workspace

**Obsidian(비정형 문서·회의록·VoC) + Linear(실행 이슈 보드) + SQLite-WASM Operational Ontology**를 하나로 결합한 Local-First 의사결정 워크스페이스입니다.

일반 노트앱과 이슈 트래커가 분리되어 생기는 문제—**"이 작업을 왜 하는가(근거 누락)", "결정 하나가 바뀌면 어떤 이슈와 KPI가 영향받는가(영향도 불투명)"**—를 **SQLite 3.55 WASM Property Graph (`WITH RECURSIVE` CTE + FTS5 + Append-Only Event Log)**로 해결합니다.

---

## 핵심 아키텍처

```text
Browser (0ms Local-First · GitHub Pages / Vercel 정적 배포)
  ├─ React + Tailwind (Obsidian Notes · Linear Board · Causal Graph · GraphRAG Eval)
  ├─ IndexedDB Binary Persistence (sqlite3_js_db_export / sqlite3_deserialize)
  └─ Core Engine (src/core/db.ts — 순수 TypeScript + 공식 @sqlite.org/sqlite-wasm 3.55)
       ├─ Property Graph Tables: nodes · edges · events (Append-only Audit Log)
       ├─ SQL WITH RECURSIVE CTE: What-If 영향도 분석 · 계보 추적 · 순환 의존성 감지
       ├─ Search & Retrieval: SQLite FTS5(BM25) + Dense Vector + Hybrid RRF + Ontology GraphRAG
       └─ Obsidian Vault 호환: [[relation:ID]] 위키링크 자동 파싱 · .md / .sqlite Export·Import

Node.js CLI / Agent Layer (동일 Core Engine + SQLite 스키마 공유)
  ├─ MCP Stdio Server (src/mcp/server.ts — kerno_search, kerno_impact_analysis, kerno_diagnostics, HITL guarded commit)
  └─ 18-Case Multi-Hop Eval Harness (src/eval/run_eval.ts — benchmarks/latest_report.md)
```

### 왜 무거운 Neo4j 대신 `SQLite-WASM + Recursive CTE`인가?
1. **진짜 Local-First & 서버비 0원**: 브라우저 내부에서 공식 SQLite 3.55 WASM이 직접 돌아가므로 COOP/COEP 제약 없이 GitHub Pages / Vercel에 정적 배포되며, 모든 그래프 탐색과 진단이 **1~4ms** 안에 끝납니다.
2. **단일 진실 원천(Single Source of Truth)**: 웹 앱, MCP 서버, 정량 벤치마크 하네스가 100% 동일한 SQLite DDL과 쿼리를 공유합니다.
3. **실무 확장성**: `nodes / edges / events` 테이블과 표준 SQL `WITH RECURSIVE` 쿼리는 PostgreSQL 환경으로도 그대로 이식 가능합니다.

---

## 온톨로지 모델 & 3종 기본 워크스페이스 프리셋

- **5개 코어 오브젝트**: `Signal`(고객 VoC·회의록·리서치) · `Decision`(의사결정·가설·ADR) · `Issue`(실행 티켓) · `Entity`(고객사·파트너·시스템 모듈) · `Outcome`(KPI·SLA·매출 목표)
- **6개 타입 관계**: `supports` · `contradicts` · `spawns` · `blocks` · `depends_on` · `targets`
- **원클릭 프리셋 3종 (+ 빈 개인 볼트)**:
  1. **PO / PM (`po-pm`)**: AI 프로덕트 온보딩/신뢰도 VoC → 가설 결정 → 스프린트 이슈 → 활성화율/NPS KPI
  2. **KR-JP BD / FDE (`kr-jp-bd`)**: 일본 엔터프라이즈 고객 보안/APPI 요구사항 · SI 파트너 제휴 → PoC 이슈 → ARR 목표
  3. **Eng / AX (`eng-ax`)**: RAG P95 지연 장애 · DataHub 계보 감사 → Hybrid Search/NiFi ADR → OpenSearch/Dify 배포 → SLA 목표

---

## 주요 기능

- **Obsidian + Linear + Graph 3-in-1 UI**: 마크다운 `[[supports:DEC-01]]` 입력 시 SQLite 그래프 엣지 자동 생성, Linear 칸반/리스트 뷰에서 근거·결정·목표 KPI 배지 즉시 확인, `Cmd+K` 커맨드 팔레트 및 숫자 단축키(`1`–`4`).
- **What-If Impact Simulation (`WITH RECURSIVE`)**: 특정 Signal/Decision/Issue 클릭 시 변경 파급 효과(`H1`, `H2`, `H3` 홉)와 영향받는 Open Issue · Outcome KPI를 밀리초 단위로 하이라이트.
- **Decision Hygiene Diagnostics (6종 자동 진단)**:
  - 근거(`Signal`/`Decision`) 없이 진행 중인 이슈 (`ungrounded_issue`)
  - 목표 KPI(`Outcome`)에 도달하지 못하는 작업 (`unlinked_outcome`, 재귀 CTE)
  - 반박 근거(`contradicts`)가 누적된 활성 결정 (`contradicted_decision`)
  - 미완료 노드에 차단된 긴급/고우선순위 이슈 (`blocked_high_priority`)
  - `blocks`/`depends_on` 순환 의존성 (`dependency_cycle`, 재귀 CTE)
  - 미연결 방치 노트 (`orphan_signal`)
- **AI Note Ingest (HITL 승인 흐름)**: 한국어·일본어·영어 회의록 원문에서 `Signal → Decision → Issue → Outcome` 노드와 엣지 초안을 추출해 diff 검토 후 승인 시에만 SQLite와 Audit Log에 반영.
- **MCP Server (`src/mcp/server.ts`)**: `kerno_search`, `kerno_impact_analysis`, `kerno_diagnostics`, `kerno_propose_from_note`, `kerno_commit_proposal`(`approved=true` 및 감사 사유 필수) 제공.

---

## 정량 벤치마크 결과 (18개 멀티홉 시나리오)

원본 리포트: [`benchmarks/latest_report.md`](benchmarks/latest_report.md) · [`benchmarks/latest_report.json`](benchmarks/latest_report.json)  
(`po-pm` 6건 · `kr-jp-bd` 6건 · `eng-ax` 6건, SQLite 3.55.0 WASM 실측)

| Retrieval Strategy | Multi-Hop Recall | Critical Hop Recall | Full Chain Hit (≥75%) | Avg Context Tokens | Avg Latency | P95 Latency |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Flat BM25 (SQLite FTS5) | 65.8% | 52.8% | 50.0% | 223 | 1.39 ms | 3.26 ms |
| Flat Dense Vector | 57.5% | 41.7% | 27.8% | 236 | 0.39 ms | 1.20 ms |
| Flat Hybrid (BM25 + Vector RRF) | 64.4% | 50.0% | 44.4% | 233 | 2.23 ms | 4.46 ms |
| **Ontology GraphRAG (Hybrid + Recursive CTE)** | **100.0%** | **100.0%** | **100.0%** | **495** | **2.34 ms** | **3.67 ms** |

**핵심 인사이트**: 단순 키워드·벡터 검색(Flat Hybrid)은 원문 키워드가 겹치는 1홉 문서까지만 찾아내어 하위 블로킹 이슈나 영향받는 KPI 같은 핵심 홉의 절반(`50.0%`)을 놓쳤습니다. 반면 Hybrid 시드 + SQL `WITH RECURSIVE` 2-hop 온톨로지 확장은 **P95 3.67ms** 지연으로 멀티홉 인과 사슬 **100.0%**를 복원했습니다.

---

## 빠른 시작

```bash
# 1. 의존성 설치 (Node 20+)
npm install

# 2. 로컬 웹 앱 실행
npm run dev

# 3. 전체 테스트 실행 (SQLite-WASM 코어 · 18케이스 Eval · Stdio MCP E2E)
npm test

# 4. 18개 멀티홉 벤치마크 리포트 재생성
npm run eval

# 5. 프로덕션 빌드 (dist/ 정적 산출물)
npm run build

# 6. MCP 서버 실행 (stdio)
KERNO_DB_PATH=./kerno.sqlite npm run mcp
```
