import type { KotoHubDB } from '../core/db.js';
import type { RetrievalOutput, WorkspacePresetId } from '../core/types.js';

export interface EvalCase {
  id: string;
  workspaceId: Exclude<WorkspacePresetId, 'blank'>;
  category: 'multi_hop_impact' | 'blocker_to_kpi' | 'contradiction_audit' | 'cross_lingual';
  query: string;
  /** Ground-truth node IDs needed to answer the multi-hop question completely */
  expectedNodeIds: string[];
  /** Critical downstream/upstream causal hop IDs that flat keyword search typically misses */
  criticalHopIds: string[];
}

export const EVAL_CASES: EvalCase[] = [
  // --- PO / PM Workspace (6 cases) ---
  {
    id: 'pm-01',
    workspaceId: 'po-pm',
    category: 'multi_hop_impact',
    query: '온보딩 이탈 인터뷰 결과로 파생된 실행 이슈와 목표 활성화율 KPI는?',
    expectedNodeIds: ['SIG-01', 'DEC-01', 'ISS-01', 'OUT-01'],
    criticalHopIds: ['ISS-01', 'OUT-01'],
  },
  {
    id: 'pm-02',
    workspaceId: 'po-pm',
    category: 'blocker_to_kpi',
    query: 'AI 요약 환각 CS 티켓 급증 대응을 막고 있는 블로킹 이슈와 영향받는 지표는?',
    expectedNodeIds: ['SIG-02', 'DEC-02', 'ISS-02', 'ISS-03', 'OUT-02'],
    criticalHopIds: ['ISS-03', 'OUT-02'],
  },
  {
    id: 'pm-03',
    workspaceId: 'po-pm',
    category: 'contradiction_audit',
    query: '게이미피케이션 A/B 테스트 반박 근거 때문에 중단 검토해야 할 진행 중 이슈는?',
    expectedNodeIds: ['SIG-03', 'DEC-03', 'ISS-04'],
    criticalHopIds: ['ISS-04'],
  },
  {
    id: 'pm-04',
    workspaceId: 'po-pm',
    category: 'blocker_to_kpi',
    query: '검색 인덱스 Span 메타데이터 작업이 지연되면 어떤 UI 이슈와 고객 NPS 목표가 타격을 받나?',
    expectedNodeIds: ['ISS-03', 'ISS-02', 'DEC-02', 'OUT-02'],
    criticalHopIds: ['ISS-02', 'OUT-02'],
  },
  {
    id: 'pm-05',
    workspaceId: 'po-pm',
    category: 'multi_hop_impact',
    query: 'AI Copilot 서비스 모듈에 연결된 실행 이슈들과 그 근거 결정은?',
    expectedNodeIds: ['ENT-02', 'ISS-02', 'ISS-03', 'DEC-02'],
    criticalHopIds: ['DEC-02', 'ISS-02'],
  },
  {
    id: 'pm-06',
    workspaceId: 'po-pm',
    category: 'multi_hop_impact',
    query: '역할별 원클릭 온보딩 프리셋 결정이 바뀌면 영향받는 모듈과 목표 지표는?',
    expectedNodeIds: ['DEC-01', 'ISS-01', 'ENT-01', 'OUT-01'],
    criticalHopIds: ['ENT-01', 'OUT-01'],
  },

  // --- KR-JP BD / FDE Workspace (6 cases) ---
  {
    id: 'bd-01',
    workspaceId: 'kr-jp-bd',
    category: 'blocker_to_kpi',
    query: '도쿄 리테일 A사 보안 요구사항 때문에 생긴 작업 중 PoC 배포를 막고 있는 이슈와 매출 목표는?',
    expectedNodeIds: ['SIG-01', 'DEC-01', 'ISS-01', 'ISS-02', 'OUT-01'],
    criticalHopIds: ['ISS-02', 'OUT-01'],
  },
  {
    id: 'bd-02',
    workspaceId: 'kr-jp-bd',
    category: 'cross_lingual',
    query: '日本 SI 파트너 B사 稟議書 ROI 요구사항에서 파생된 실행 이슈와 ARR 목표는?',
    expectedNodeIds: ['SIG-02', 'DEC-02', 'ISS-03', 'ENT-02', 'OUT-01'],
    criticalHopIds: ['ISS-03', 'OUT-01'],
  },
  {
    id: 'bd-03',
    workspaceId: 'kr-jp-bd',
    category: 'contradiction_audit',
    query: '일본 APPI 개인정보보호법 검토로 반박된 기존 출시 계획은 무엇인가?',
    expectedNodeIds: ['SIG-03', 'DEC-03'],
    criticalHopIds: ['DEC-03'],
  },
  {
    id: 'bd-04',
    workspaceId: 'kr-jp-bd',
    category: 'multi_hop_impact',
    query: '일본어 PII 마스킹 미들웨어 지연 시 영향받는 고객사와 최종 비즈니스 성과는?',
    expectedNodeIds: ['ISS-01', 'ISS-02', 'ENT-01', 'OUT-01'],
    criticalHopIds: ['ENT-01', 'OUT-01'],
  },
  {
    id: 'bd-05',
    workspaceId: 'kr-jp-bd',
    category: 'cross_lingual',
    query: '顧客ヒアリング 도쿄 리전 격리 요구와 연결된 아키텍처 결정 및 PoC 이슈는?',
    expectedNodeIds: ['SIG-01', 'DEC-01', 'ISS-01', 'ISS-02'],
    criticalHopIds: ['ISS-01', 'ISS-02'],
  },
  {
    id: 'bd-06',
    workspaceId: 'kr-jp-bd',
    category: 'multi_hop_impact',
    query: '일본 엔터프라이즈 ARR 3.5억 목표에 연결된 모든 전략 결정과 핵심 마일스톤은?',
    expectedNodeIds: ['OUT-01', 'DEC-01', 'DEC-02', 'ISS-02'],
    criticalHopIds: ['DEC-01', 'DEC-02'],
  },

  // --- Eng / AX Platform Workspace (6 cases) ---
  {
    id: 'eng-01',
    workspaceId: 'eng-ax',
    category: 'blocker_to_kpi',
    query: 'RAG P95 6.8초 지연 장애 분석에서 나온 결정과 블루그린 배포를 막고 있는 이슈, 최종 SLA는?',
    expectedNodeIds: ['SIG-01', 'DEC-01', 'ISS-01', 'ISS-02', 'OUT-01'],
    criticalHopIds: ['ISS-02', 'OUT-01'],
  },
  {
    id: 'eng-02',
    workspaceId: 'eng-ax',
    category: 'multi_hop_impact',
    query: '보안팀 DataHub 계보 감사 피드백으로 시작된 NiFi 이슈와 대상 파이프라인은?',
    expectedNodeIds: ['SIG-02', 'DEC-02', 'ISS-03', 'ENT-02'],
    criticalHopIds: ['ISS-03', 'ENT-02'],
  },
  {
    id: 'eng-03',
    workspaceId: 'eng-ax',
    category: 'contradiction_audit',
    query: 'Neo4j 인프라 비용 +45% 벤치마크가 반박하는 아키텍처 결정은?',
    expectedNodeIds: ['SIG-03', 'DEC-03'],
    criticalHopIds: ['DEC-03'],
  },
  {
    id: 'eng-04',
    workspaceId: 'eng-ax',
    category: 'blocker_to_kpi',
    query: 'OpenSearch 업그레이드 지연이 어떤 Dify 배포 이슈와 검색 SLA 목표에 영향을 주나?',
    expectedNodeIds: ['ISS-01', 'ISS-02', 'ENT-01', 'OUT-01'],
    criticalHopIds: ['ISS-02', 'OUT-01'],
  },
  {
    id: 'eng-05',
    workspaceId: 'eng-ax',
    category: 'multi_hop_impact',
    query: 'NiFi 수집 오류 분리 ADR이 타깃하는 인프라 컴포넌트와 목표 SLA는?',
    expectedNodeIds: ['DEC-02', 'ISS-03', 'ENT-02', 'OUT-01'],
    criticalHopIds: ['ENT-02', 'OUT-01'],
  },
  {
    id: 'eng-06',
    workspaceId: 'eng-ax',
    category: 'multi_hop_impact',
    query: 'Hybrid BM25+Vector 온톨로지 2단 검색 ADR의 근거 장애 리포트와 파생 이슈는?',
    expectedNodeIds: ['DEC-01', 'SIG-01', 'ISS-01', 'ISS-02'],
    criticalHopIds: ['SIG-01', 'ISS-02'],
  },
];

export type EvalMethodName = 'flat_bm25' | 'flat_vector' | 'flat_hybrid' | 'ontology_graphrag';

export interface EvalMethodSummary {
  method: EvalMethodName;
  label: string;
  avgNodeRecall: number; // 0..1
  criticalHopRecall: number; // 0..1
  fullChainHitRate: number; // % of cases where >=75% of expected multi-hop nodes retrieved
  avgTokens: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  casesEvaluated: number;
}

export interface EvalCaseDetail {
  caseId: string;
  workspaceId: string;
  category: string;
  query: string;
  results: Record<
    EvalMethodName,
    {
      recall: number;
      criticalRecall: number;
      retrievedIds: string[];
      tokens: number;
      latencyMs: number;
    }
  >;
}

export interface BenchmarkReport {
  generatedAt: string;
  sqliteVersion: string;
  totalCases: number;
  summaries: EvalMethodSummary[];
  details: EvalCaseDetail[];
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Math.round(sorted[idx] * 100) / 100;
}

function runMethod(db: KotoHubDB, method: EvalMethodName, workspaceId: string, query: string): RetrievalOutput {
  switch (method) {
    case 'flat_bm25':
      return db.searchFlatBM25(workspaceId, query, 4);
    case 'flat_vector':
      return db.searchVector(workspaceId, query, 4);
    case 'flat_hybrid':
      return db.searchHybrid(workspaceId, query, 4);
    case 'ontology_graphrag':
      return db.searchGraphRAG(workspaceId, query, 2, 2);
  }
}

const METHOD_LABELS: Record<EvalMethodName, string> = {
  flat_bm25: 'Flat BM25 (SQLite FTS5)',
  flat_vector: 'Flat Dense Vector',
  flat_hybrid: 'Flat Hybrid (BM25 + Vector RRF)',
  ontology_graphrag: 'Ontology GraphRAG (Hybrid + Recursive CTE)',
};

export function runBenchmarkSuite(db: KotoHubDB): BenchmarkReport {
  const methods: EvalMethodName[] = ['flat_bm25', 'flat_vector', 'flat_hybrid', 'ontology_graphrag'];

  const acc: Record<
    EvalMethodName,
    { recalls: number[]; critRecalls: number[]; fullHits: number; tokens: number[]; latencies: number[] }
  > = {
    flat_bm25: { recalls: [], critRecalls: [], fullHits: 0, tokens: [], latencies: [] },
    flat_vector: { recalls: [], critRecalls: [], fullHits: 0, tokens: [], latencies: [] },
    flat_hybrid: { recalls: [], critRecalls: [], fullHits: 0, tokens: [], latencies: [] },
    ontology_graphrag: { recalls: [], critRecalls: [], fullHits: 0, tokens: [], latencies: [] },
  };

  const details: EvalCaseDetail[] = [];

  for (const c of EVAL_CASES) {
    const perCase = {} as EvalCaseDetail['results'];

    for (const m of methods) {
      const out = runMethod(db, m, c.workspaceId, c.query);
      const gotSet = new Set(out.hits.map((h) => h.node.id));
      const matched = c.expectedNodeIds.filter((id) => gotSet.has(id)).length;
      const recall = matched / c.expectedNodeIds.length;
      const critMatched = c.criticalHopIds.filter((id) => gotSet.has(id)).length;
      const criticalRecall = critMatched / c.criticalHopIds.length;

      acc[m].recalls.push(recall);
      acc[m].critRecalls.push(criticalRecall);
      if (recall >= 0.75) acc[m].fullHits += 1;
      acc[m].tokens.push(out.estimatedTokens);
      acc[m].latencies.push(out.latencyMs);

      perCase[m] = {
        recall: Math.round(recall * 1000) / 1000,
        criticalRecall: Math.round(criticalRecall * 1000) / 1000,
        retrievedIds: out.hits.map((h) => h.node.id),
        tokens: out.estimatedTokens,
        latencyMs: out.latencyMs,
      };
    }

    details.push({
      caseId: c.id,
      workspaceId: c.workspaceId,
      category: c.category,
      query: c.query,
      results: perCase,
    });
  }

  const summaries: EvalMethodSummary[] = methods.map((m) => {
    const bucket = acc[m];
    const n = bucket.recalls.length || 1;
    const avg = (arr: number[]) => arr.reduce((a, b) => a + b, 0) / n;
    return {
      method: m,
      label: METHOD_LABELS[m],
      avgNodeRecall: Math.round(avg(bucket.recalls) * 1000) / 1000,
      criticalHopRecall: Math.round(avg(bucket.critRecalls) * 1000) / 1000,
      fullChainHitRate: Math.round((bucket.fullHits / n) * 1000) / 1000,
      avgTokens: Math.round(avg(bucket.tokens)),
      avgLatencyMs: Math.round(avg(bucket.latencies) * 100) / 100,
      p95LatencyMs: percentile(bucket.latencies, 95),
      casesEvaluated: EVAL_CASES.length,
    };
  });

  return {
    generatedAt: new Date().toISOString(),
    sqliteVersion: db.sqliteVersion,
    totalCases: EVAL_CASES.length,
    summaries,
    details,
  };
}
