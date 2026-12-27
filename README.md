# KotoHub (코토허브 · 言事 Hub)

**Live Demo**: https://felix0708.github.io/kotohub/ *(회원가입 없이 1초 체험 · 서버비 0원 GitHub Pages 배포)*

**문서(言 · Obsidian)와 실행(事 · Linear)이 하나의 온톨로지로 모이는 Local-First 워크스페이스**입니다.  
**SQLite 3.55 WASM Property Graph (`WITH RECURSIVE` CTE + FTS5 + Append-Only Event Log)**, **옵시디언식 Force-Directed 네트워크 그래프 + 5열 인과 흐름도**, **로컬 AI 브리지 (`Ollama · agy · codex · claude`)**, **MCP Stdio 서버**, **18케이스 멀티홉 GraphRAG 정량 벤치마크**를 단일 TypeScript/SQLite 코어 위에 통합했습니다.

---

## 주요 기능

- **Obsidian + Linear 2-in-1 실사용 UX**:
  - **메모 편집기**: `#태그` 칩 편집, `[[` 입력 시 항목 자동완성 및 그래프 엣지 자동 연결, 마크다운 미리보기(클릭 토글 체크박스 포함), 다중/번들 `.md` 백업·복원.
  - **할 일 보드**: Linear식 칸반 드래그 앤 드롭(`대기 → 할 일 → 진행 중 → 막힘 → 완료`) 및 각 카드의 근거 결정·목표 KPI 배지 표시.
- **연결과 인사이트 (2가지 그래프 뷰 + 자동 점검)**:
  - **네트워크 그래프**: 연결 수에 비례한 노드 크기, `#주제` 허브, 6종 타입 필터 칩, 드래그·휠 확대/축소.
  - **흐름 지도 & "이게 바뀌면?"**: SQL `WITH RECURSIVE` CTE로 결정 변경 시 연쇄 영향받는 할 일·목표를 밀리초 단위로 하이라이트.
  - **자동 점검 6종**: 근거 없는 할 일 · 목표 KPI 미연결 · 반박 누적 결정 · 고우선순위 블로킹 · 순환 의존성 감지 · 미연결 메모.
- **로컬 개인용 vs 공개 웹 데모 자동 분기**:
  - **로컬 실행(`npm run dev`)**: `시작 샘플` 없이 빈 개인 공간으로 깔끔하게 시작하며, **`~/KotoHub/kotohub.sqlite`** 파일에 자동 동기화(MCP 서버와 실시간 공유) + 내 맥의 **Ollama · agy · claude · codex** 즉시 연동.
  - **공개 웹 데모(`github.io`)**: 방문자가 바로 눌러볼 수 있게 `시작 샘플 (AI 제품 기획)`과 오프라인 GraphRAG 비교 모드로 즉시 실행.

---

## 핵심 아키텍처

```text
Browser (0ms Local-First · 라이트/다크 모드 · GitHub Pages 정적 배포)
  ├─ React + Tailwind (홈 · 메모 · 할 일 칸반 DnD · 연결과 인사이트[네트워크/흐름] · AI 비서)
  ├─ 동적 워크스페이스 (이름 변경 · 확인 가드 · 온디맨드 템플릿 추가)
  ├─ 로컬 디스크 자동 저장(~/KotoHub/kotohub.sqlite · 300ms 디바운스) + IndexedDB + .sqlite/.md 백업·복원
  └─ Core Engine (src/core/db.ts · KotoHubDB — 공식 @sqlite.org/sqlite-wasm 3.55)
       ├─ Property Graph Tables: workspaces · nodes · edges · events (Append-only Audit Log)
       ├─ SQL WITH RECURSIVE CTE: What-If 영향도 분석 · 계보 추적 · 순환 의존성 감지
       └─ Search & Retrieval: SQLite FTS5(BM25) + Dense Vector + Hybrid RRF + Ontology GraphRAG

Local AI Bridge & Agent Layer (npm run dev 시 자동 활성화)
  ├─ Local AI Bridge (src/server/ai_bridge.ts): /api/db 디스크 동기화 + Ollama · agy · claude · codex CLI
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
| Flat BM25 (SQLite FTS5) | 65.8% | 52.8% | 50.0% | 223 | 3.03 ms |
| Flat Dense Vector | 57.5% | 41.7% | 27.8% | 236 | 1.76 ms |
| Flat Hybrid (BM25 + Vector RRF) | 64.4% | 50.0% | 44.4% | 233 | 3.70 ms |
| **Ontology GraphRAG (Hybrid + Recursive CTE)** | **100.0%** | **100.0%** | **100.0%** | **495** | **4.46 ms** |

---

## 빠른 시작

```bash
# 1. 의존성 설치 (Node 20+)
npm install

# 2. 로컬 실행 (빈 개인 공간 + ~/KotoHub/kotohub.sqlite 자동 저장 + 로컬 AI 4종 연동)
npm run dev

# 3. 전체 테스트 실행 (SQLite-WASM 코어 · .md 번들 왕복 · 18케이스 Eval · Stdio MCP E2E)
npm test

# 4. 18개 멀티홉 벤치마크 실행
npm run eval

# 5. 프로덕션 정적 빌드
npm run build

# 6. MCP 서버 실행 (stdio — 로컬 웹 앱과 기본 ~/KotoHub/kotohub.sqlite 공유)
npm run mcp
```
