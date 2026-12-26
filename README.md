# KotoHub (코토허브 · 言事 Hub)

**문서(言 · Obsidian)와 실행(事 · Linear)이 하나의 온톨로지로 모이는 Local-First 워크스페이스**입니다.  
**SQLite 3.55 WASM Property Graph (`WITH RECURSIVE` CTE + FTS5 + Append-Only Event Log)**, **로컬 AI 브리지 (`Ollama · agy · codex · claude`)**, **MCP Stdio 서버**, **18케이스 멀티홉 GraphRAG 정량 벤치마크**를 단일 TypeScript/SQLite 코어 위에 통합했습니다.

---

## 핵심 아키텍처

```text
Browser (0ms Local-First · 라이트/다크 모드 · GitHub Pages 정적 배포 가능)
  ├─ React + Tailwind (홈 · 메모 · 할 일 보드 · 연결 지도 · AI 비서)
  ├─ 동적 워크스페이스 (로컬 실행 시 빈 개인 공간 자동 시작 · 웹 데모 시 시작 샘플 + 온디맨드 템플릿)
  ├─ 로컬 디스크 자동 저장(~/KotoHub/kotohub.sqlite · MCP 실시간 공유) + IndexedDB + .sqlite/.md 백업·복원
  └─ Core Engine (src/core/db.ts — 순수 TypeScript + 공식 @sqlite.org/sqlite-wasm 3.55)
       ├─ Property Graph Tables: workspaces · nodes · edges · events (Append-only Audit Log)
       ├─ SQL WITH RECURSIVE CTE: "이게 바뀌면?" 영향도 분석 · 계보 추적 · 순환 의존성 감지
       └─ Search & Retrieval: SQLite FTS5(BM25) + Dense Vector + Hybrid RRF + Ontology GraphRAG

Local AI Bridge & Agent Layer (npm run dev 시 자동 활성화)
  ├─ Local AI Bridge (src/server/ai_bridge.ts): Ollama · agy · codex · claude CLI 원클릭 선택
  │    ├─ 회의록 원문 → 메모/결정/할 일/목표 구조화 초안 생성 (HITL 승인 후 반영)
  │    └─ 일반 검색 vs 온톨로지 GraphRAG 실제 LLM 답변 나란히 비교
  ├─ MCP Stdio Server (src/mcp/server.ts): kotohub_search · kotohub_impact_analysis · kotohub_diagnostics · HITL guarded commit
  └─ 18-Case Multi-Hop Eval Harness (src/eval/run_eval.ts — benchmarks/latest_report.md)
```

---

## 정량 벤치마크 결과 (18개 멀티홉 시나리오)

원본 리포트: [`benchmarks/latest_report.md`](benchmarks/latest_report.md) (`po-pm` · `kr-jp-bd` · `eng-ax` 각 6건, SQLite 3.55.0 WASM 실측)

| Retrieval Strategy | Multi-Hop Recall | Critical Hop Recall | Full Chain Hit (≥75%) | Avg Context Tokens | P95 Latency |
| --- | ---: | ---: | ---: | ---: | ---: |
| Flat BM25 (SQLite FTS5) | 65.8% | 52.8% | 50.0% | 223 | 3.84 ms |
| Flat Dense Vector | 57.5% | 41.7% | 27.8% | 236 | 0.80 ms |
| Flat Hybrid (BM25 + Vector RRF) | 64.4% | 50.0% | 44.4% | 233 | 3.76 ms |
| **Ontology GraphRAG (Hybrid + Recursive CTE)** | **100.0%** | **100.0%** | **100.0%** | **495** | **4.87 ms** |

---

## 빠른 시작

```bash
# 1. 의존성 설치 (Node 20+)
npm install

# 2. 로컬 실행 (웹 앱 + Ollama / agy / codex / claude 로컬 AI 브리지 자동 연결)
npm run dev

# 3. 전체 테스트 실행 (SQLite-WASM 코어 · 18케이스 Eval · Stdio MCP E2E)
npm test

# 4. 18개 멀티홉 벤치마크 실행
npm run eval

# 5. 프로덕션 정적 빌드
npm run build

# 6. MCP 서버 실행 (stdio — 웹에서 백업한 .sqlite 파일과 그대로 공유 가능)
KOTOHUB_DB_PATH=./kotohub.sqlite npm run mcp
```
