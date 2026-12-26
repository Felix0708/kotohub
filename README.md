# Haru (하루 · 春) — 메모에서 결정, 할 일, 목표까지 잇는 온톨로지 워크스페이스

**Obsidian(메모·회의록) + Linear(할 일 보드) + SQLite-WASM Operational Ontology + 로컬 AI (`Ollama · agy · codex · claude`)**를 하나로 결합한 Local-First 의사결정 워크스페이스입니다.

일반 메모앱과 할 일 보드가 끊겨 생기는 문제—**"이 일을 왜 하는가(근거 누락)", "결정 하나가 바뀌면 어떤 일과 목표가 영향받는가(영향도 불투명)"**—를 부드러운 UX와 **SQLite 3.55 WASM Property Graph (`WITH RECURSIVE` CTE + FTS5 + Append-Only Event Log)**로 해결합니다.

---

## 핵심 아키텍처

```text
Browser (0ms Local-First · 라이트/다크 모드 · GitHub Pages 정적 배포 가능)
  ├─ React + Tailwind (홈 · 메모 · 할 일 보드 · 연결 지도 · AI 비서)
  ├─ IndexedDB Binary Persistence (sqlite3_js_db_export / sqlite3_deserialize)
  └─ Core Engine (src/core/db.ts — 순수 TypeScript + 공식 @sqlite.org/sqlite-wasm 3.55)
       ├─ Property Graph Tables: nodes · edges · events (Append-only Audit Log)
       ├─ SQL WITH RECURSIVE CTE: "이게 바뀌면?" 영향도 분석 · 계보 추적 · 순환 의존성 감지
       ├─ Search & Retrieval: SQLite FTS5(BM25) + Dense Vector + Hybrid RRF + Ontology GraphRAG
       └─ Obsidian 호환: [[relation:ID]] 위키링크 자동 연결 · .md / .sqlite 백업·복원

Local AI Bridge & Agent Layer (npm run dev 시 자동 활성화)
  ├─ Local AI Bridge (src/server/ai_bridge.ts): Ollama · agy · codex · claude CLI 원클릭 선택
  │    ├─ 회의록 원문 → 메모/결정/할 일/목표 구조화 초안 생성 (HITL 승인 후 반영)
  │    └─ 일반 검색 vs 온톨로지 GraphRAG 실제 LLM 답변 나란히 비교
  ├─ MCP Stdio Server (src/mcp/server.ts): haru_search · haru_impact_analysis · haru_diagnostics · HITL guarded commit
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

# 6. MCP 서버 실행 (stdio)
HARU_DB_PATH=./haru.sqlite npm run mcp
```
