import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { KotoHubDB } from '../src/core/db.js';
import { seedAllPresets } from '../src/core/presets.js';
import { runBenchmarkSuite } from '../src/eval/benchmark.js';

describe('GraphRAG 18-Case Eval Harness', () => {
  it('Ontology GraphRAG significantly outperforms Flat BM25 and Flat Vector on multi-hop recall', async () => {
    const db = await KotoHubDB.open();
    seedAllPresets(db);
    const report = runBenchmarkSuite(db);
    db.close();

    expect(report.totalCases).toBe(18);
    const byMethod = new Map(report.summaries.map((s) => [s.method, s]));
    const bm25 = byMethod.get('flat_bm25')!;
    const vec = byMethod.get('flat_vector')!;
    const hybrid = byMethod.get('flat_hybrid')!;
    const graph = byMethod.get('ontology_graphrag')!;

    expect(graph.avgNodeRecall).toBeGreaterThan(hybrid.avgNodeRecall);
    expect(graph.criticalHopRecall).toBeGreaterThan(bm25.criticalHopRecall);
    expect(graph.criticalHopRecall).toBeGreaterThan(vec.criticalHopRecall);
    expect(graph.fullChainHitRate).toBeGreaterThanOrEqual(0.75);
  });
});

describe('KotoHub MCP Server (Stdio E2E)', () => {
  it('connects over stdio, runs diagnostics/impact/search, and enforces guarded write approval', async () => {
    const transport = new StdioClientTransport({
      command: 'npx',
      args: ['tsx', 'src/mcp/server.ts'],
      cwd: process.cwd(),
      env: { ...process.env, KOTOHUB_IN_MEMORY: '1' } as Record<string, string>,
    });
    const client = new Client({ name: 'kotohub-test-client', version: '1.0.0' });
    await client.connect(transport);

    try {
      const tools = await client.listTools();
      const names = tools.tools.map((t) => t.name);
      expect(names).toContain('kotohub_search');
      expect(names).toContain('kotohub_impact_analysis');
      expect(names).toContain('kotohub_diagnostics');
      expect(names).toContain('kotohub_propose_from_note');
      expect(names).toContain('kotohub_commit_proposal');

      const diagRes = await client.callTool({
        name: 'kotohub_diagnostics',
        arguments: { workspace_id: 'kr-jp-bd' },
      });
      const diagJson = JSON.parse((diagRes.content as { text: string }[])[0].text);
      expect(diagJson.counts.contradicted_decision).toBeGreaterThanOrEqual(1);
      expect(diagJson.counts.blocked_high_priority).toBeGreaterThanOrEqual(1);

      const impactRes = await client.callTool({
        name: 'kotohub_impact_analysis',
        arguments: { workspace_id: 'kr-jp-bd', node_id: 'DEC-01', max_depth: 4 },
      });
      const impactJson = JSON.parse((impactRes.content as { text: string }[])[0].text);
      expect(impactJson.affectedOutcomes.map((o: { id: string }) => o.id)).toContain('OUT-01');

      const propRes = await client.callTool({
        name: 'kotohub_propose_from_note',
        arguments: {
          workspace_id: 'kr-jp-bd',
          title: 'MCP E2E 테스트 회의록',
          raw_text: '결정: MCP 기반 감사 자동화 도입\n이슈: 감사 리포트 배치 구현',
        },
      });
      const propText = (propRes.content as { text: string }[])[0].text;

      const blocked = await client.callTool({
        name: 'kotohub_commit_proposal',
        arguments: {
          workspace_id: 'kr-jp-bd',
          approved: false,
          actor: 'test-agent',
          reason: 'Should be blocked',
          proposal_json: propText,
        },
      });
      expect(blocked.isError).toBe(true);

      const committed = await client.callTool({
        name: 'kotohub_commit_proposal',
        arguments: {
          workspace_id: 'kr-jp-bd',
          approved: true,
          actor: 'test-agent',
          reason: 'Approved in E2E test',
          proposal_json: propText,
        },
      });
      const commitJson = JSON.parse((committed.content as { text: string }[])[0].text);
      expect(commitJson.status).toBe('COMMITTED');
      expect(commitJson.createdNodeIds.length).toBe(3);
    } finally {
      await client.close();
    }
  }, 20_000);
});
