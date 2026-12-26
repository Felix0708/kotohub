# Haru Retrieval Benchmark Report

- Generated: `2026-12-26T11:16:43.218Z`
- Engine: `SQLite 3.55.0 WASM (FTS5 + Dense Vector + WITH RECURSIVE CTE)`
- Cases: `18` multi-hop scenarios across `po-pm`, `kr-jp-bd`, `eng-ax`

| Retrieval Strategy | Multi-Hop Recall | Critical Hop Recall | Full Chain Hit (≥75%) | Avg Context Tokens | Avg Latency | P95 Latency |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Flat BM25 (SQLite FTS5) | 65.8% | 52.8% | 50.0% | 223 | 1.66 ms | 6.57 ms |
| Flat Dense Vector | 57.5% | 41.7% | 27.8% | 236 | 0.48 ms | 1.38 ms |
| Flat Hybrid (BM25 + Vector RRF) | 64.4% | 50.0% | 44.4% | 233 | 2.38 ms | 4.3 ms |
| Ontology GraphRAG (Hybrid + Recursive CTE) | 100.0% | 100.0% | 100.0% | 495 | 2.62 ms | 5.58 ms |
