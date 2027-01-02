import { describe, expect, it } from 'vitest';
import { KotoHubDB } from '../src/core/db.js';
import { seedAllPresets, seedWorkspace } from '../src/core/presets.js';

describe('KotoHubDB SQLite-WASM Property Graph Core', () => {
  it('opens SQLite 3.5x WASM, persists via binary export/deserialize, and records append-only audit events', async () => {
    const db = await KotoHubDB.open();
    expect(db.sqliteVersion.startsWith('3.')).toBe(true);

    seedWorkspace(db, 'po-pm');
    const nodesBefore = db.listNodes('po-pm');
    const edgesBefore = db.listEdges('po-pm');
    const eventsBefore = db.listEvents('po-pm', 100);

    expect(nodesBefore.length).toBeGreaterThanOrEqual(15);
    expect(edgesBefore.length).toBeGreaterThanOrEqual(14);
    expect(eventsBefore.length).toBeGreaterThanOrEqual(nodesBefore.length);

    // Binary snapshot roundtrip (same mechanism used for browser IndexedDB & .sqlite export)
    const bytes = db.exportBytes();
    expect(bytes.byteLength).toBeGreaterThan(10_000);
    db.close();

    const restored = await KotoHubDB.open(bytes);
    expect(restored.listNodes('po-pm').length).toBe(nodesBefore.length);
    expect(restored.listEdges('po-pm').length).toBe(edgesBefore.length);
    restored.close();
  });

  it('runs SQL WITH RECURSIVE multi-hop What-If Impact Analysis across causal chains', async () => {
    const db = await KotoHubDB.open();
    seedWorkspace(db, 'kr-jp-bd');

    // Impact from SIG-01 (Tokyo retail customer meeting) -> DEC-01 -> ISS-01/ISS-02 -> ENT-01/OUT-01
    const impact = db.analyzeImpact('kr-jp-bd', 'SIG-01', 4);
    const hitIds = new Set(impact.hits.map((h) => h.node.id));

    expect(hitIds.has('DEC-01')).toBe(true);
    expect(hitIds.has('ISS-01')).toBe(true);
    expect(hitIds.has('ISS-02')).toBe(true);
    expect(hitIds.has('ENT-01')).toBe(true);
    expect(hitIds.has('OUT-01')).toBe(true);
    expect(impact.affectedOutcomes.map((o) => o.id)).toContain('OUT-01');
    expect(impact.hits.find((h) => h.node.id === 'DEC-01')?.hop).toBe(1);
    expect(impact.hits.find((h) => h.node.id === 'ISS-02')?.hop).toBe(2);
    db.close();
  });

  it('detects all 6 decision hygiene anomalies including recursive dependency cycles', async () => {
    const db = await KotoHubDB.open();
    seedWorkspace(db, 'po-pm');

    // Add a deliberate 2-node dependency cycle to verify WITH RECURSIVE cycle detection
    db.upsertNode({ workspaceId: 'po-pm', id: 'ISS-98', type: 'issue', title: 'Cycle Node A', status: 'todo' });
    db.upsertNode({ workspaceId: 'po-pm', id: 'ISS-99', type: 'issue', title: 'Cycle Node B', status: 'todo' });
    db.addEdge({ workspaceId: 'po-pm', sourceId: 'ISS-98', targetId: 'ISS-99', relation: 'blocks' });
    db.addEdge({ workspaceId: 'po-pm', sourceId: 'ISS-99', targetId: 'ISS-98', relation: 'blocks' });

    const diag = db.runDiagnostics('po-pm');
    expect(diag.counts.ungrounded_issue).toBeGreaterThanOrEqual(1); // ISS-05
    expect(diag.counts.contradicted_decision).toBeGreaterThanOrEqual(1); // DEC-03
    expect(diag.counts.blocked_high_priority).toBeGreaterThanOrEqual(1); // ISS-02 blocked by ISS-03
    expect(diag.counts.unlinked_outcome).toBeGreaterThanOrEqual(1); // DEC-03 / ISS-04 / ISS-05
    expect(diag.counts.orphan_signal).toBeGreaterThanOrEqual(1); // SIG-04
    expect(diag.counts.dependency_cycle).toBe(1);
    expect(diag.healthScore).toBeLessThan(80);
    db.close();
  });

  it('parses Obsidian [[relation:ID]] wikilinks and roundtrips Obsidian Markdown Vault export/import', async () => {
    const db = await KotoHubDB.open();
    seedWorkspace(db, 'eng-ax');

    db.upsertNode({
      workspaceId: 'eng-ax',
      id: 'SIG-99',
      type: 'signal',
      title: 'ArgoCD 배포 검증 메모',
      body: '스테이징 검증 완료. [[supports:DEC-01]] 및 [[targets:OUT-01]] 확인.',
      syncWikiLinks: true,
    });

    const edges = db.listEdges('eng-ax');
    expect(edges.some((e) => e.sourceId === 'SIG-99' && e.targetId === 'DEC-01' && e.relation === 'supports')).toBe(
      true,
    );
    expect(edges.some((e) => e.sourceId === 'SIG-99' && e.targetId === 'OUT-01' && e.relation === 'targets')).toBe(
      true,
    );

    const exported = db.exportObsidianVault('eng-ax');
    expect(exported.length).toBe(db.listNodes('eng-ax').length);

    const db2 = await KotoHubDB.open();
    const res = db2.importObsidianVault('imported-eng', exported);
    expect(res.nodesImported).toBe(exported.length);
    expect(res.edgesSynced).toBeGreaterThanOrEqual(edges.length);

    // Also verify single-file bundled markdown export (`<!-- FILE: ... -->`) roundtrips back into all nodes
    const bundledMd = exported.map((f) => `<!-- FILE: ${f.filename} -->\n${f.content}`).join('\n\n---\n\n');
    const db3 = await KotoHubDB.open();
    const bundledRes = db3.importObsidianVault('imported-bundle', [
      { filename: 'kotohub-eng-ax-obsidian.md', content: bundledMd },
    ]);
    expect(bundledRes.nodesImported).toBe(exported.length);
    expect(bundledRes.edgesSynced).toBeGreaterThanOrEqual(edges.length);
    db.close();
    db2.close();
    db3.close();
  });

  it('surfaces multi-hop causal context in Ontology GraphRAG that Flat Hybrid search misses', async () => {
    const db = await KotoHubDB.open();
    seedAllPresets(db);

    const cmp = db.compareRetrieval('kr-jp-bd', '도쿄 리테일 A사 개인정보 마스킹 요구사항으로 인해 영향받는 목표 매출과 블로킹 이슈는?', 3);
    expect(cmp.graph.hits.length).toBeGreaterThan(cmp.flat.hits.length);
    expect(cmp.graph.causalPaths.length).toBeGreaterThan(0);
    expect(cmp.newlySurfacedIds.length).toBeGreaterThan(0);

    const graphIds = new Set(cmp.graph.hits.map((h) => h.node.id));
    expect(graphIds.has('SIG-01') || graphIds.has('DEC-01')).toBe(true);
    expect(graphIds.has('OUT-01')).toBe(true);
    db.close();
  });

  it('extracts structured Signal -> Decision -> Issue -> Outcome proposals from raw meeting notes and commits with audit log', async () => {
    const db = await KotoHubDB.open();
    seedWorkspace(db, 'po-pm');

    const proposal = db.proposeFromRawNote(
      'po-pm',
      '12월 PO 주간 회의록',
      [
        '결정: 엔터프라이즈 SSO 로그인 옵션을 1분기 우선 로드맵으로 확정',
        '이슈: Okta SAML 연동 백엔드 API 구현 (긴급)',
        '목표: 대기업 파일럿 전환율 40% 달성',
        '참고: 기존 DEC-01 온보딩 흐름과 연계',
      ].join('\n'),
    );

    expect(proposal.nodes.map((n) => n.type)).toEqual(['signal', 'decision', 'issue', 'outcome']);
    expect(proposal.edges.length).toBeGreaterThanOrEqual(3);

    const committed = db.commitProposal('po-pm', proposal, 'dongchul', 'Weekly PO review approval');
    expect(committed.createdNodes.length).toBe(4);
    expect(committed.createdEdges.length).toBeGreaterThanOrEqual(3);

    const latestEvents = db.listEvents('po-pm', 10);
    expect(latestEvents.some((ev) => ev.actor === 'dongchul' && ev.reason === 'Weekly PO review approval')).toBe(true);
    db.close();
  });

  it('parses single-line quick capture with prefix, priority, #tags, and @mentions (matching existing or creating new Entity)', async () => {
    const db = await KotoHubDB.open();
    db.upsertWorkspaceRecord('personal', '내 공간', 'blank');
    const existingEnt = db.upsertNode({
      workspaceId: 'personal',
      id: 'ENT-01',
      type: 'entity',
      title: '토스 (FDE · AIOC)',
    });

    // 1. Match existing entity via partial @mention + prefix + #tags + !priority
    const res1 = db.quickCapture('personal', '할일: 면접 질문 정리 @토스 #면접 #이직 !긴급');
    expect(res1.node.type).toBe('issue');
    expect(res1.node.title).toBe('면접 질문 정리');
    expect(res1.node.priority).toBe('urgent');
    expect(res1.node.tags).toEqual(['면접', '이직']);
    expect(res1.linkedNodes.map((n) => n.id)).toEqual([existingEnt.id]);
    expect(res1.createdEntities.length).toBe(0);

    // 2. Auto-create new Entity when @mention does not exist yet
    const res2 = db.quickCapture('personal', '결정: 신규 파트너 우선 검토 @채널톡 #일본');
    expect(res2.node.type).toBe('decision');
    expect(res2.node.title).toBe('신규 파트너 우선 검토');
    expect(res2.createdEntities.length).toBe(1);
    expect(res2.createdEntities[0].title).toBe('채널톡');

    const edges = db.listEdges('personal');
    expect(edges.some((e) => e.sourceId === res1.node.id && e.targetId === 'ENT-01' && e.relation === 'targets')).toBe(true);
    expect(
      edges.some(
        (e) => e.sourceId === res2.node.id && e.targetId === res2.createdEntities[0].id && e.relation === 'targets',
      ),
    ).toBe(true);
    db.close();
  });

  it('indexes 1-line task resolutions in FTS5/Vector search, recommends similar past resolutions, and preserves them on vault roundtrip', async () => {
    const db = await KotoHubDB.open();
    db.upsertWorkspaceRecord('ops', '운영', 'blank');

    const ent = db.upsertNode({ workspaceId: 'ops', id: 'ENT-01', type: 'entity', title: '결제 API 게이트웨이' });
    const resolved = db.upsertNode({
      workspaceId: 'ops',
      id: 'ISS-01',
      type: 'issue',
      title: '결제 API 타임아웃 간헐적 발생',
      status: 'done',
      tags: ['결제', '장애'],
      meta: {
        resolution: '커넥션 풀 상한을 50으로 상향하고 재시도 백오프 적용 후 타임아웃 0건',
        resolvedAt: '2027-01-01T10:00:00.000Z',
      },
    });
    db.upsertNode({
      workspaceId: 'ops',
      id: 'ISS-02',
      type: 'issue',
      title: '사무실 의자 교체 요청',
      status: 'done',
      tags: ['총무'],
      meta: { resolution: '총무팀 구매 완료' },
    });
    const active = db.upsertNode({
      workspaceId: 'ops',
      id: 'ISS-03',
      type: 'issue',
      title: '결제 API 타임아웃 재발 조사',
      status: 'in_progress',
      tags: ['결제'],
    });
    db.addEdge({ workspaceId: 'ops', sourceId: resolved.id, targetId: ent.id, relation: 'targets' });
    db.addEdge({ workspaceId: 'ops', sourceId: active.id, targetId: ent.id, relation: 'targets' });

    // 1. Resolution text itself is searchable via existing Hybrid (FTS5 + Vector) engine
    const search = db.searchHybrid('ops', '커넥션 풀 백오프', 3);
    expect(search.hits.map((h) => h.node.id)).toContain('ISS-01');

    // 2. Similar resolutions recommender surfaces ISS-01 first and excludes unrelated ISS-02
    const recs = db.findSimilarResolutions('ops', active.id, 3);
    expect(recs.length).toBeGreaterThanOrEqual(1);
    expect(recs[0].node.id).toBe('ISS-01');
    expect(recs[0].resolution).toContain('커넥션 풀');
    expect(recs.some((r) => r.node.id === 'ISS-02')).toBe(false);

    // 3. Obsidian markdown vault export/import preserves meta.resolution
    const exported = db.exportObsidianVault('ops');
    const db2 = await KotoHubDB.open();
    db2.importObsidianVault('ops-re', exported);
    const restored = db2.getNode('ops-re', 'ISS-01');
    expect(restored?.meta.resolution).toBe(resolved.meta.resolution);

    db.close();
    db2.close();
  });
});
