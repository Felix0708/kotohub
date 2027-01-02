import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { SCHEMA_SQL } from './schema.js';
import {
  cosineSimilarity,
  embedText,
  estimateTokens,
  parseQuickCapture,
  parseWikiLinks,
  toFtsTokens,
  tokenizeMultilingual,
} from './text.js';
import type {
  AuditEvent,
  CausalPath,
  ComparisonResult,
  DiagnosticItem,
  DiagnosticKind,
  DiagnosticsReport,
  ExtractionProposal,
  ImpactHit,
  ImpactReport,
  NodeType,
  OntologyEdge,
  OntologyNode,
  Priority,
  ProposedEdge,
  ProposedNode,
  RelationType,
  RetrievalOutput,
  SearchHit,
  WorkspacePresetId,
  WorkspaceRecord,
} from './types.js';

// Minimal typing for sqlite-wasm OO1 API
interface Sqlite3Module {
  oo1: {
    DB: new (filename?: string) => SqliteDB;
  };
  capi: {
    sqlite3_js_db_export: (db: SqliteDB) => Uint8Array;
    sqlite3_deserialize: (
      pDb: number,
      schema: string,
      pData: number,
      dbSize: number,
      bufferSize: number,
      flags: number,
    ) => number;
    SQLITE_DESERIALIZE_FREEONCLOSE: number;
    SQLITE_DESERIALIZE_RESIZEABLE: number;
  };
  wasm: {
    allocFromTypedArray: (arr: Uint8Array) => number;
  };
  version: { libVersion: string };
}

interface SqliteDB {
  pointer: number;
  exec: (
    opts:
      | string
      | {
          sql: string;
          bind?: unknown[] | Record<string, unknown>;
          rowMode?: 'object' | 'array';
          resultRows?: unknown[];
        },
  ) => void;
  close: () => void;
}

let sqliteModulePromise: Promise<Sqlite3Module> | null = null;

async function getSqlite3(): Promise<Sqlite3Module> {
  if (!sqliteModulePromise) {
    sqliteModulePromise = (sqlite3InitModule as unknown as (opts?: Record<string, unknown>) => Promise<Sqlite3Module>)({
      print: () => {},
      printErr: () => {},
    });
  }
  return sqliteModulePromise;
}

const PREFIX_BY_TYPE: Record<NodeType, string> = {
  signal: 'SIG',
  decision: 'DEC',
  issue: 'ISS',
  entity: 'ENT',
  outcome: 'OUT',
};

const DEFAULT_STATUS_BY_TYPE: Record<NodeType, string> = {
  signal: 'active',
  decision: 'proposed',
  issue: 'todo',
  entity: 'active',
  outcome: 'active',
};

function nowIso(): string {
  return new Date().toISOString();
}

function defaultRelationForTypes(src: NodeType, tgt: NodeType): RelationType {
  if (src === 'signal' && tgt === 'decision') return 'supports';
  if (src === 'decision' && tgt === 'issue') return 'spawns';
  if (src === 'issue' && tgt === 'issue') return 'blocks';
  if (tgt === 'outcome' || tgt === 'entity') return 'targets';
  return 'supports';
}

function sanitizeFtsQuery(query: string): string {
  const tokens = tokenizeMultilingual(query)
    .map((t) => t.replace(/["'*^():-]/g, ''))
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) return '';
  return Array.from(new Set(tokens))
    .slice(0, 12)
    .map((t) => `"${t}"*`)
    .join(' OR ');
}

function rowToNode(r: Record<string, unknown>): OntologyNode {
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    type: r.type as NodeType,
    title: String(r.title),
    body: String(r.body ?? ''),
    status: String(r.status),
    priority: r.priority as Priority,
    confidence: Number(r.confidence ?? 80),
    tags: JSON.parse(String(r.tags_json || '[]')) as string[],
    meta: JSON.parse(String(r.meta_json || '{}')) as Record<string, string | number | boolean>,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function rowToEdge(r: Record<string, unknown>): OntologyEdge {
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    sourceId: String(r.source_id),
    targetId: String(r.target_id),
    relation: r.relation as RelationType,
    weight: Number(r.weight ?? 1.0),
    note: String(r.note ?? ''),
    createdAt: String(r.created_at),
  };
}

export interface UpsertNodeInput {
  id?: string;
  workspaceId: string;
  type: NodeType;
  title: string;
  body?: string;
  status?: string;
  priority?: Priority;
  confidence?: number;
  tags?: string[];
  meta?: Record<string, string | number | boolean>;
  actor?: string;
  reason?: string;
  syncWikiLinks?: boolean;
}

export class KotoHubDB {
  private sqlite3: Sqlite3Module;
  private db: SqliteDB;

  private constructor(sqlite3: Sqlite3Module, db: SqliteDB) {
    this.sqlite3 = sqlite3;
    this.db = db;
  }

  static async open(initialBytes?: Uint8Array): Promise<KotoHubDB> {
    const sqlite3 = await getSqlite3();
    const db = new sqlite3.oo1.DB(':memory:');
    if (initialBytes && initialBytes.byteLength > 0) {
      const p = sqlite3.wasm.allocFromTypedArray(initialBytes);
      const rc = sqlite3.capi.sqlite3_deserialize(
        db.pointer,
        'main',
        p,
        initialBytes.byteLength,
        initialBytes.byteLength,
        sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE,
      );
      if (rc !== 0) {
        db.close();
        throw new Error(`sqlite3_deserialize failed with code ${rc}`);
      }
    }
    db.exec(SCHEMA_SQL);
    return new KotoHubDB(sqlite3, db);
  }

  get sqliteVersion(): string {
    return this.sqlite3.version.libVersion;
  }

  exportBytes(): Uint8Array {
    return this.sqlite3.capi.sqlite3_js_db_export(this.db);
  }

  close(): void {
    this.db.close();
  }

  private queryRows(sql: string, bind?: unknown[]): Record<string, unknown>[] {
    const rows: Record<string, unknown>[] = [];
    this.db.exec({ sql, bind, rowMode: 'object', resultRows: rows });
    return rows;
  }

  private runSql(sql: string, bind?: unknown[]): void {
    this.db.exec({ sql, bind });
  }

  private recordEvent(
    workspaceId: string,
    eventType: string,
    subjectId: string,
    payload: Record<string, unknown>,
    actor = 'user',
    reason = '',
  ): void {
    this.runSql(
      `INSERT INTO events (workspace_id, event_type, actor, subject_id, payload_json, reason, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [workspaceId, eventType, actor, subjectId, JSON.stringify(payload), reason, nowIso()],
    );
  }

  private indexNode(node: OntologyNode): void {
    const tagStr = node.tags.join(' ');
    const resStr = typeof node.meta?.resolution === 'string' ? node.meta.resolution : '';
    const fullText = `${node.id} ${node.title} ${node.body} ${tagStr} ${resStr}`;
    const tokens = toFtsTokens(fullText);

    this.runSql(`DELETE FROM nodes_fts WHERE workspace_id = ? AND node_id = ?`, [
      node.workspaceId,
      node.id,
    ]);
    this.runSql(
      `INSERT INTO nodes_fts (workspace_id, node_id, title, body, tags, tokens) VALUES (?, ?, ?, ?, ?, ?)`,
      [node.workspaceId, node.id, node.title, resStr ? `${node.body}\n${resStr}` : node.body, tagStr, tokens],
    );

    const vec = embedText(fullText);
    this.runSql(
      `INSERT OR REPLACE INTO node_vectors (workspace_id, node_id, vector_json) VALUES (?, ?, ?)`,
      [node.workspaceId, node.id, JSON.stringify(vec)],
    );
  }

  nextNodeId(workspaceId: string, type: NodeType): string {
    const prefix = PREFIX_BY_TYPE[type];
    const rows = this.queryRows(
      `SELECT id FROM nodes WHERE workspace_id = ? AND id LIKE ?`,
      [workspaceId, `${prefix}-%`],
    );
    let maxNum = 0;
    for (const r of rows) {
      const m = String(r.id).match(/-(\d+)$/);
      if (m) maxNum = Math.max(maxNum, Number(m[1]));
    }
    return `${prefix}-${String(maxNum + 1).padStart(2, '0')}`;
  }

  clearWorkspace(workspaceId: string): void {
    this.runSql(`DELETE FROM nodes_fts WHERE workspace_id = ?`, [workspaceId]);
    this.runSql(`DELETE FROM node_vectors WHERE workspace_id = ?`, [workspaceId]);
    this.runSql(`DELETE FROM edges WHERE workspace_id = ?`, [workspaceId]);
    this.runSql(`DELETE FROM events WHERE workspace_id = ?`, [workspaceId]);
    this.runSql(`DELETE FROM nodes WHERE workspace_id = ?`, [workspaceId]);
  }

  listWorkspaces(): string[] {
    return this.queryRows(
      `SELECT id AS workspace_id FROM workspaces
       UNION
       SELECT DISTINCT workspace_id FROM nodes
       ORDER BY workspace_id`,
    ).map((r) => String(r.workspace_id));
  }

  listWorkspaceRecords(): WorkspaceRecord[] {
    const rows = this.queryRows(`SELECT id, name, template_id, created_at FROM workspaces ORDER BY created_at ASC`);
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      templateId: (String(r.template_id || 'blank') as WorkspacePresetId),
      createdAt: String(r.created_at),
    }));
  }

  upsertWorkspaceRecord(id: string, name: string, templateId: WorkspacePresetId = 'blank'): WorkspaceRecord {
    const now = nowIso();
    this.runSql(
      `INSERT INTO workspaces (id, name, template_id, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name`,
      [id, name.trim() || id, templateId, now],
    );
    const rows = this.queryRows(`SELECT id, name, template_id, created_at FROM workspaces WHERE id = ?`, [id]);
    const r = rows[0];
    return {
      id: String(r.id),
      name: String(r.name),
      templateId: String(r.template_id || 'blank') as WorkspacePresetId,
      createdAt: String(r.created_at),
    };
  }

  deleteWorkspace(workspaceId: string): void {
    this.clearWorkspace(workspaceId);
    this.runSql(`DELETE FROM workspaces WHERE id = ?`, [workspaceId]);
  }

  getNode(workspaceId: string, id: string): OntologyNode | null {
    const rows = this.queryRows(`SELECT * FROM nodes WHERE workspace_id = ? AND id = ?`, [
      workspaceId,
      id,
    ]);
    return rows[0] ? rowToNode(rows[0]) : null;
  }

  listNodes(workspaceId: string, type?: NodeType): OntologyNode[] {
    const rows = type
      ? this.queryRows(
          `SELECT * FROM nodes WHERE workspace_id = ? AND type = ? ORDER BY updated_at DESC, id ASC`,
          [workspaceId, type],
        )
      : this.queryRows(
          `SELECT * FROM nodes WHERE workspace_id = ? ORDER BY updated_at DESC, id ASC`,
          [workspaceId],
        );
    return rows.map(rowToNode);
  }

  listEdges(workspaceId: string): OntologyEdge[] {
    return this.queryRows(
      `SELECT * FROM edges WHERE workspace_id = ? ORDER BY created_at DESC, id ASC`,
      [workspaceId],
    ).map(rowToEdge);
  }

  listEvents(workspaceId: string, limit = 40): AuditEvent[] {
    return this.queryRows(
      `SELECT * FROM events WHERE workspace_id = ? ORDER BY id DESC LIMIT ?`,
      [workspaceId, limit],
    ).map((r) => ({
      id: Number(r.id),
      workspaceId: String(r.workspace_id),
      eventType: String(r.event_type),
      actor: String(r.actor),
      subjectId: String(r.subject_id),
      payload: JSON.parse(String(r.payload_json || '{}')) as Record<string, unknown>,
      reason: String(r.reason ?? ''),
      createdAt: String(r.created_at),
    }));
  }

  upsertNode(input: UpsertNodeInput): OntologyNode {
    const id = input.id || this.nextNodeId(input.workspaceId, input.type);
    const existing = this.getNode(input.workspaceId, id);
    const now = nowIso();

    const node: OntologyNode = {
      id,
      workspaceId: input.workspaceId,
      type: input.type,
      title: input.title.trim(),
      body: input.body ?? existing?.body ?? '',
      status: input.status ?? existing?.status ?? DEFAULT_STATUS_BY_TYPE[input.type],
      priority: input.priority ?? existing?.priority ?? 'medium',
      confidence: input.confidence ?? existing?.confidence ?? 80,
      tags: input.tags ?? existing?.tags ?? [],
      meta: input.meta ?? existing?.meta ?? {},
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    this.runSql(
      `INSERT INTO nodes (
        id, workspace_id, type, title, body, status, priority, confidence,
        tags_json, meta_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(workspace_id, id) DO UPDATE SET
        type = excluded.type,
        title = excluded.title,
        body = excluded.body,
        status = excluded.status,
        priority = excluded.priority,
        confidence = excluded.confidence,
        tags_json = excluded.tags_json,
        meta_json = excluded.meta_json,
        updated_at = excluded.updated_at`,
      [
        node.id,
        node.workspaceId,
        node.type,
        node.title,
        node.body,
        node.status,
        node.priority,
        node.confidence,
        JSON.stringify(node.tags),
        JSON.stringify(node.meta),
        node.createdAt,
        node.updatedAt,
      ],
    );

    this.indexNode(node);

    this.recordEvent(
      node.workspaceId,
      existing ? 'node.updated' : 'node.created',
      node.id,
      { type: node.type, title: node.title, status: node.status, priority: node.priority },
      input.actor ?? 'user',
      input.reason ?? (existing ? 'Updated node fields' : 'Created node'),
    );

    if (input.syncWikiLinks !== false) {
      this.syncWikiLinksForNode(node, input.actor ?? 'user');
    }

    return node;
  }

  /**
   * Single-line quick capture: parses prefix (`할일:`, `결정:`, `목표:`, `대상:`, `메모:`),
   * `#tags`, `!priority`, and `@mentions` (matching existing nodes or creating a new Entity),
   * and links them automatically in SQLite.
   */
  quickCapture(
    workspaceId: string,
    rawInput: string,
    actor = 'user',
  ): {
    node: OntologyNode;
    linkedNodes: OntologyNode[];
    createdEntities: OntologyNode[];
  } {
    const parsed = parseQuickCapture(rawInput);
    const existing = this.listNodes(workspaceId);

    const node = this.upsertNode({
      workspaceId,
      type: parsed.type,
      title: parsed.title,
      body: '',
      priority: parsed.priority,
      tags: parsed.tags,
      actor,
      reason: `Quick capture: ${rawInput.trim().slice(0, 80)}`,
      syncWikiLinks: false,
    });

    const linkedNodes: OntologyNode[] = [];
    const createdEntities: OntologyNode[] = [];

    for (const mention of parsed.mentions) {
      const q = mention.toLowerCase();
      // Prefer exact ID -> exact title -> partial title match (entity/decision prioritized)
      let target =
        existing.find((n) => n.id.toLowerCase() === q) ??
        existing.find((n) => n.title.toLowerCase() === q) ??
        existing
          .filter((n) => n.title.toLowerCase().includes(q))
          .sort((a, b) => {
            const rank = (t: NodeType) => (t === 'entity' ? 0 : t === 'decision' ? 1 : 2);
            return rank(a.type) - rank(b.type);
          })[0];

      if (!target) {
        target = this.upsertNode({
          workspaceId,
          type: 'entity',
          title: mention,
          body: '',
          tags: [],
          actor,
          reason: `Auto-created from @${mention} in quick capture`,
          syncWikiLinks: false,
        });
        existing.push(target);
        createdEntities.push(target);
      }

      if (target.id !== node.id) {
        const relation = defaultRelationForTypes(node.type, target.type);
        this.addEdge({
          workspaceId,
          sourceId: node.id,
          targetId: target.id,
          relation,
          note: `Quick capture @${mention}`,
          actor,
          reason: `Linked via quick capture @${mention}`,
        });
        linkedNodes.push(target);
      }
    }

    return { node, linkedNodes, createdEntities };
  }

  deleteNode(workspaceId: string, id: string, actor = 'user', reason = 'Deleted node'): boolean {
    const existing = this.getNode(workspaceId, id);
    if (!existing) return false;
    this.runSql(`DELETE FROM nodes_fts WHERE workspace_id = ? AND node_id = ?`, [workspaceId, id]);
    this.runSql(`DELETE FROM nodes WHERE workspace_id = ? AND id = ?`, [workspaceId, id]);
    this.recordEvent(
      workspaceId,
      'node.deleted',
      id,
      { type: existing.type, title: existing.title },
      actor,
      reason,
    );
    return true;
  }

  addEdge(params: {
    workspaceId: string;
    sourceId: string;
    targetId: string;
    relation: RelationType;
    weight?: number;
    note?: string;
    actor?: string;
    reason?: string;
  }): OntologyEdge {
    if (params.sourceId === params.targetId) {
      throw new Error('Self-loop edge is not allowed');
    }
    const id = `${params.workspaceId}::${params.sourceId}__${params.relation}__${params.targetId}`;
    const createdAt = nowIso();
    this.runSql(
      `INSERT INTO edges (id, workspace_id, source_id, target_id, relation, weight, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(workspace_id, source_id, target_id, relation) DO UPDATE SET
         weight = excluded.weight,
         note = CASE WHEN excluded.note != '' THEN excluded.note ELSE edges.note END`,
      [
        id,
        params.workspaceId,
        params.sourceId,
        params.targetId,
        params.relation,
        params.weight ?? 1.0,
        params.note ?? '',
        createdAt,
      ],
    );
    this.recordEvent(
      params.workspaceId,
      'edge.linked',
      id,
      { sourceId: params.sourceId, targetId: params.targetId, relation: params.relation },
      params.actor ?? 'user',
      params.reason ?? params.note ?? 'Linked ontology nodes',
    );
    const rows = this.queryRows(`SELECT * FROM edges WHERE id = ? AND workspace_id = ?`, [
      id,
      params.workspaceId,
    ]);
    return rowToEdge(rows[0]);
  }

  deleteEdge(workspaceId: string, edgeId: string, actor = 'user'): boolean {
    const rows = this.queryRows(`SELECT * FROM edges WHERE workspace_id = ? AND id = ?`, [
      workspaceId,
      edgeId,
    ]);
    if (!rows[0]) return false;
    this.runSql(`DELETE FROM edges WHERE workspace_id = ? AND id = ?`, [workspaceId, edgeId]);
    this.recordEvent(
      workspaceId,
      'edge.removed',
      edgeId,
      { sourceId: rows[0].source_id, targetId: rows[0].target_id, relation: rows[0].relation },
      actor,
      'Removed ontology edge',
    );
    return true;
  }

  syncWikiLinksForNode(node: OntologyNode, actor = 'user'): OntologyEdge[] {
    const links = parseWikiLinks(node.body);
    if (links.length === 0) return [];
    const allNodes = this.listNodes(node.workspaceId);
    const byId = new Map(allNodes.map((n) => [n.id.toLowerCase(), n]));
    const byTitle = new Map(allNodes.map((n) => [n.title.toLowerCase(), n]));
    const created: OntologyEdge[] = [];

    for (const link of links) {
      const target =
        byId.get(link.target.toLowerCase()) ?? byTitle.get(link.target.toLowerCase());
      if (!target || target.id === node.id) continue;
      const relation = link.relation ?? defaultRelationForTypes(node.type, target.type);
      const edge = this.addEdge({
        workspaceId: node.workspaceId,
        sourceId: node.id,
        targetId: target.id,
        relation,
        note: 'Synced from [[wikilink]]',
        actor,
        reason: `Wiki-link ${link.raw} parsed in ${node.id}`,
      });
      created.push(edge);
    }
    return created;
  }

  /**
   * SQL WITH RECURSIVE multi-hop What-If Impact Analysis.
   * Traverses downstream causal influence (supports/contradicts/spawns/blocks/targets)
   * and reverse depends_on edges with cycle prevention.
   */
  analyzeImpact(workspaceId: string, rootId: string, maxDepth = 4): ImpactReport {
    const t0 = performance.now();
    const root = this.getNode(workspaceId, rootId);
    if (!root) throw new Error(`Node not found: ${rootId}`);

    const sql = `
      WITH RECURSIVE impact(node_id, hop, path, rel_path) AS (
        SELECT ?, 0, '|' || ? || '|', ''
        UNION ALL
        SELECT
          next_node,
          i.hop + 1,
          i.path || next_node || '|',
          CASE WHEN i.rel_path = '' THEN rel ELSE i.rel_path || '>' || rel END
        FROM impact i
        JOIN (
          SELECT source_id AS curr_node, target_id AS next_node, relation AS rel
          FROM edges
          WHERE workspace_id = ? AND relation IN ('supports', 'contradicts', 'spawns', 'blocks', 'targets')
          UNION ALL
          SELECT target_id AS curr_node, source_id AS next_node, 'depends_on' AS rel
          FROM edges
          WHERE workspace_id = ? AND relation = 'depends_on'
        ) g ON g.curr_node = i.node_id
        WHERE i.hop < ?
          AND instr(i.path, '|' || g.next_node || '|') = 0
      )
      SELECT node_id, MIN(hop) AS min_hop, path, rel_path
      FROM impact
      WHERE hop > 0
      GROUP BY node_id
      ORDER BY min_hop ASC, node_id ASC
    `;

    const rows = this.queryRows(sql, [rootId, rootId, workspaceId, workspaceId, maxDepth]);
    const nodesMap = new Map(this.listNodes(workspaceId).map((n) => [n.id, n]));

    const hits: ImpactHit[] = [];
    const affectedCounts: Record<NodeType, number> = {
      signal: 0,
      decision: 0,
      issue: 0,
      entity: 0,
      outcome: 0,
    };

    for (const r of rows) {
      const node = nodesMap.get(String(r.node_id));
      if (!node) continue;
      const hop = Number(r.min_hop);
      const pathIds = String(r.path).split('|').filter(Boolean);
      const relationChain = String(r.rel_path).split('>').filter(Boolean) as RelationType[];

      let severity: ImpactHit['severity'] = 'low';
      if (node.type === 'outcome' || node.priority === 'urgent' || relationChain.includes('blocks')) {
        severity = hop <= 2 ? 'critical' : 'high';
      } else if (hop === 1 || node.priority === 'high') {
        severity = 'high';
      } else if (hop === 2) {
        severity = 'medium';
      }

      hits.push({ node, hop, pathIds, relationChain, severity });
      affectedCounts[node.type] += 1;
    }

    const affectedOutcomes = hits.filter((h) => h.node.type === 'outcome').map((h) => h.node);
    const affectedOpenIssues = hits
      .filter((h) => h.node.type === 'issue' && h.node.status !== 'done')
      .map((h) => h.node);

    return {
      root,
      hits,
      affectedCounts,
      affectedOutcomes,
      affectedOpenIssues,
      latencyMs: Math.round((performance.now() - t0) * 100) / 100,
    };
  }

  /**
   * SQL-powered Decision Hygiene & Lineage Diagnostics:
   * 1. Ungrounded Issues (no upstream Signal or Decision)
   * 2. Unlinked Outcomes (Decision or active Issue with no recursive path to Outcome)
   * 3. Contradicted Decisions (contradicts edges >= supports edges)
   * 4. Blocked High-Priority Issues
   * 5. Dependency Cycles (SQL WITH RECURSIVE cycle detector)
   * 6. Orphan Signals (Signal notes not referenced by any Decision/Issue)
   */
  runDiagnostics(workspaceId: string): DiagnosticsReport {
    const t0 = performance.now();
    const items: DiagnosticItem[] = [];
    const counts: Record<DiagnosticKind, number> = {
      ungrounded_issue: 0,
      unlinked_outcome: 0,
      contradicted_decision: 0,
      blocked_high_priority: 0,
      dependency_cycle: 0,
      orphan_signal: 0,
    };

    // 1. Ungrounded Issues
    const ungrounded = this.queryRows(
      `SELECT n.id, n.title, n.status FROM nodes n
       WHERE n.workspace_id = ? AND n.type = 'issue' AND n.status != 'done'
         AND NOT EXISTS (
           SELECT 1 FROM edges e
           JOIN nodes src ON src.workspace_id = e.workspace_id AND src.id = e.source_id
           WHERE e.workspace_id = n.workspace_id
             AND e.target_id = n.id
             AND src.type IN ('decision', 'signal')
         )`,
      [workspaceId],
    );
    for (const r of ungrounded) {
      counts.ungrounded_issue += 1;
      items.push({
        id: `diag-ungrounded-${r.id}`,
        kind: 'ungrounded_issue',
        severity: 'warning',
        title: `근거 없는 실행 이슈: ${r.id}`,
        detail: `"${r.title}" 이슈가 상위 Signal(고객/리서치) 또는 Decision(의사결정) 없이 진행(${r.status}) 중입니다.`,
        nodeIds: [String(r.id)],
        recommendation: '관련 Signal/Decision과 spawns 또는 supports 엣지로 연결하거나 스코프 재검토',
      });
    }

    // 2. Unlinked Outcomes (Decisions or active Issues that cannot reach any Outcome via recursive CTE)
    const unlinkedOutcomes = this.queryRows(
      `WITH RECURSIVE reach(start_id, curr_id, depth, path) AS (
         SELECT id, id, 0, '|' || id || '|'
         FROM nodes
         WHERE workspace_id = ? AND (type = 'decision' OR (type = 'issue' AND status != 'done'))
         UNION ALL
         SELECT r.start_id, e.target_id, r.depth + 1, r.path || e.target_id || '|'
         FROM reach r
         JOIN edges e ON e.workspace_id = ? AND e.source_id = r.curr_id
         WHERE r.depth < 4 AND instr(r.path, '|' || e.target_id || '|') = 0
       )
       SELECT n.id, n.type, n.title FROM nodes n
       WHERE n.workspace_id = ?
         AND (n.type = 'decision' OR (n.type = 'issue' AND n.status != 'done'))
         AND n.status != 'deprecated'
         AND NOT EXISTS (
           SELECT 1 FROM reach r
           JOIN nodes dst ON dst.workspace_id = n.workspace_id AND dst.id = r.curr_id
           WHERE r.start_id = n.id AND dst.type = 'outcome'
         )`,
      [workspaceId, workspaceId, workspaceId],
    );
    for (const r of unlinkedOutcomes) {
      counts.unlinked_outcome += 1;
      items.push({
        id: `diag-outcome-${r.id}`,
        kind: 'unlinked_outcome',
        severity: 'info',
        title: `목표 KPI(Outcome) 미연결: ${r.id}`,
        detail: `"${r.title}" (${r.type})가 어떤 Outcome(KPI/성과 지표)에도 도달하지 않습니다.`,
        nodeIds: [String(r.id)],
        recommendation: 'targets 엣지로 측정 가능한 Outcome KPI에 연결해 우선순위 근거 확보',
      });
    }

    // 3. Contradicted Decisions
    const contradicted = this.queryRows(
      `SELECT
         d.id, d.title, d.status,
         SUM(CASE WHEN e.relation = 'supports' THEN e.weight ELSE 0 END) AS sup_w,
         SUM(CASE WHEN e.relation = 'contradicts' THEN e.weight ELSE 0 END) AS con_w,
         GROUP_CONCAT(CASE WHEN e.relation = 'contradicts' THEN e.source_id END) AS con_ids
       FROM nodes d
       LEFT JOIN edges e ON e.workspace_id = d.workspace_id AND e.target_id = d.id
       WHERE d.workspace_id = ? AND d.type = 'decision' AND d.status != 'deprecated'
       GROUP BY d.id
       HAVING con_w > 0 AND con_w >= sup_w`,
      [workspaceId],
    );
    for (const r of contradicted) {
      counts.contradicted_decision += 1;
      const conIds = String(r.con_ids || '').split(',').filter(Boolean);
      items.push({
        id: `diag-contradicted-${r.id}`,
        kind: 'contradicted_decision',
        severity: 'error',
        title: `반박 근거 누적된 의사결정: ${r.id}`,
        detail: `"${r.title}" 결정에 반박 근거(${conIds.join(', ')})가 찬성 근거 이상으로 쌓였는데 상태가 ${r.status}입니다.`,
        nodeIds: [String(r.id), ...conIds],
        recommendation: 'What-if 영향도 분석 실행 후 결정 재검토 또는 하위 이슈 중단 검토',
      });
    }

    // 4. Blocked High-Priority Issues
    const blockedHigh = this.queryRows(
      `SELECT tgt.id, tgt.title, tgt.priority, src.id AS blocker_id, src.title AS blocker_title
       FROM edges e
       JOIN nodes src ON src.workspace_id = e.workspace_id AND src.id = e.source_id
       JOIN nodes tgt ON tgt.workspace_id = e.workspace_id AND tgt.id = e.target_id
       WHERE e.workspace_id = ? AND e.relation = 'blocks'
         AND tgt.type = 'issue' AND tgt.status != 'done'
         AND tgt.priority IN ('urgent', 'high')
         AND src.status != 'done'`,
      [workspaceId],
    );
    for (const r of blockedHigh) {
      counts.blocked_high_priority += 1;
      items.push({
        id: `diag-blocked-${r.id}-${r.blocker_id}`,
        kind: 'blocked_high_priority',
        severity: 'error',
        title: `고우선순위 이슈 블로킹: ${r.id}`,
        detail: `[${String(r.priority).toUpperCase()}] "${r.title}"가 미완료 노드 ${r.blocker_id}("${r.blocker_title}")에 의해 차단됨.`,
        nodeIds: [String(r.id), String(r.blocker_id)],
        recommendation: `${r.blocker_id} 병목을 우선 해소하거나 우회 경로 의사결정 필요`,
      });
    }

    // 5. Dependency Cycles via SQL WITH RECURSIVE
    const cycles = this.queryRows(
      `WITH RECURSIVE walk(start_id, curr_id, depth, path) AS (
         SELECT source_id, target_id, 1, '|' || source_id || '|' || target_id || '|'
         FROM edges
         WHERE workspace_id = ? AND relation IN ('blocks', 'depends_on')
         UNION ALL
         SELECT w.start_id, e.target_id, w.depth + 1, w.path || e.target_id || '|'
         FROM walk w
         JOIN edges e ON e.workspace_id = ? AND e.source_id = w.curr_id AND e.relation IN ('blocks', 'depends_on')
         WHERE w.depth < 6
           AND (e.target_id = w.start_id OR instr(w.path, '|' || e.target_id || '|') = 0)
       )
       SELECT start_id, path FROM walk WHERE curr_id = start_id LIMIT 10`,
      [workspaceId, workspaceId],
    );
    const seenCycleKeys = new Set<string>();
    for (const r of cycles) {
      const ids = String(r.path).split('|').filter(Boolean);
      const unique = Array.from(new Set(ids));
      const key = [...unique].sort().join(',');
      if (seenCycleKeys.has(key)) continue;
      seenCycleKeys.add(key);
      counts.dependency_cycle += 1;
      items.push({
        id: `diag-cycle-${key}`,
        kind: 'dependency_cycle',
        severity: 'error',
        title: `순환 의존성 감지: ${ids.join(' → ')}`,
        detail: `blocks/depends_on 관계에 순환 루프가 존재해 실행 순서가 교착 상태입니다.`,
        nodeIds: unique,
        recommendation: '순환 고리의 엣지 중 하나를 제거하거나 작업을 분리하세요.',
      });
    }

    // 6. Orphan Signals
    const orphanSignals = this.queryRows(
      `SELECT n.id, n.title FROM nodes n
       WHERE n.workspace_id = ? AND n.type = 'signal'
         AND NOT EXISTS (
           SELECT 1 FROM edges e
           WHERE e.workspace_id = n.workspace_id AND (e.source_id = n.id OR e.target_id = n.id)
         )`,
      [workspaceId],
    );
    for (const r of orphanSignals) {
      counts.orphan_signal += 1;
      items.push({
        id: `diag-orphan-sig-${r.id}`,
        kind: 'orphan_signal',
        severity: 'info',
        title: `미연결 리서치/노트: ${r.id}`,
        detail: `"${r.title}" Signal 노트가 어떤 의사결정·이슈와도 연결되지 않고 방치되어 있습니다.`,
        nodeIds: [String(r.id)],
        recommendation: '본문에 [[supports:DEC-01]] 링크를 추가하거나 새 Decision으로 승격',
      });
    }

    const penalty =
      counts.contradicted_decision * 14 +
      counts.blocked_high_priority * 10 +
      counts.dependency_cycle * 18 +
      counts.ungrounded_issue * 9 +
      counts.unlinked_outcome * 4 +
      counts.orphan_signal * 3;

    const healthScore = Math.max(0, Math.min(100, 100 - penalty));

    return {
      workspaceId,
      healthScore,
      items,
      counts,
      latencyMs: Math.round((performance.now() - t0) * 100) / 100,
    };
  }

  // --- RETRIEVAL ENGINES (BM25, Vector, Hybrid, Ontology GraphRAG) ---

  searchFlatBM25(workspaceId: string, query: string, k = 4): RetrievalOutput {
    const t0 = performance.now();
    const ftsQuery = sanitizeFtsQuery(query);
    const hits: SearchHit[] = [];

    if (ftsQuery) {
      const rows = this.queryRows(
        `SELECT f.node_id, bm25(nodes_fts) AS rank
         FROM nodes_fts f
         WHERE f.workspace_id = ? AND nodes_fts MATCH ?
         ORDER BY rank ASC
         LIMIT ?`,
        [workspaceId, ftsQuery, k],
      );
      for (const r of rows) {
        const node = this.getNode(workspaceId, String(r.node_id));
        if (!node) continue;
        // SQLite bm25() returns negative numbers where more negative = better match
        const score = Math.round((1 / (1 + Math.exp(Number(r.rank)))) * 1000) / 1000;
        hits.push({ node, score, method: 'bm25', hop: 0 });
      }
    }

    const contextPreview = hits
      .map((h) => `[${h.node.id} ${h.node.type.toUpperCase()}] ${h.node.title}\n${h.node.body}`)
      .join('\n\n');

    return {
      method: 'flat_bm25',
      hits,
      causalPaths: [],
      estimatedTokens: estimateTokens(contextPreview),
      latencyMs: Math.round((performance.now() - t0) * 100) / 100,
      contextPreview,
    };
  }

  searchVector(workspaceId: string, query: string, k = 4): RetrievalOutput {
    const t0 = performance.now();
    const qVec = embedText(query);
    const rows = this.queryRows(
      `SELECT node_id, vector_json FROM node_vectors WHERE workspace_id = ?`,
      [workspaceId],
    );
    const scored: { nodeId: string; score: number }[] = [];
    for (const r of rows) {
      const vec = JSON.parse(String(r.vector_json)) as number[];
      const sim = cosineSimilarity(qVec, vec);
      scored.push({ nodeId: String(r.node_id), score: sim });
    }
    scored.sort((a, b) => b.score - a.score);

    const hits: SearchHit[] = [];
    for (const s of scored.slice(0, k)) {
      if (s.score <= 0.05) continue;
      const node = this.getNode(workspaceId, s.nodeId);
      if (!node) continue;
      hits.push({
        node,
        score: Math.round(s.score * 1000) / 1000,
        method: 'vector',
        hop: 0,
      });
    }

    const contextPreview = hits
      .map((h) => `[${h.node.id} ${h.node.type.toUpperCase()}] ${h.node.title}\n${h.node.body}`)
      .join('\n\n');

    return {
      method: 'flat_vector',
      hits,
      causalPaths: [],
      estimatedTokens: estimateTokens(contextPreview),
      latencyMs: Math.round((performance.now() - t0) * 100) / 100,
      contextPreview,
    };
  }

  searchHybrid(workspaceId: string, query: string, k = 4): RetrievalOutput {
    const t0 = performance.now();
    const bm25 = this.searchFlatBM25(workspaceId, query, k * 2).hits;
    const vec = this.searchVector(workspaceId, query, k * 2).hits;
    const rrfK = 20;
    const scores = new Map<string, { node: OntologyNode; score: number }>();

    bm25.forEach((h, idx) => {
      const prev = scores.get(h.node.id);
      const add = 1.2 / (rrfK + idx + 1);
      scores.set(h.node.id, { node: h.node, score: (prev?.score ?? 0) + add });
    });
    vec.forEach((h, idx) => {
      const prev = scores.get(h.node.id);
      const add = 1.0 / (rrfK + idx + 1);
      scores.set(h.node.id, { node: h.node, score: (prev?.score ?? 0) + add });
    });

    const hits: SearchHit[] = Array.from(scores.values())
      .sort((a, b) => b.score - a.score)
      .slice(0, k)
      .map((entry) => ({
        node: entry.node,
        score: Math.round(entry.score * 1000) / 1000,
        method: 'hybrid',
        hop: 0,
      }));

    const contextPreview = hits
      .map((h) => `[${h.node.id} ${h.node.type.toUpperCase()}] ${h.node.title}\n${h.node.body}`)
      .join('\n\n');

    return {
      method: 'flat_hybrid',
      hits,
      causalPaths: [],
      estimatedTokens: estimateTokens(contextPreview),
      latencyMs: Math.round((performance.now() - t0) * 100) / 100,
      contextPreview,
    };
  }

  /**
   * Ontology GraphRAG:
   * 1. Select high-precision top seeds via Hybrid BM25 + Vector search (kSeed=2)
   * 2. Expand 2 hops via SQL WITH RECURSIVE along typed ontology edges (bidirectional causal context)
   * 3. Compress context into structured graph triples + concise summaries (high recall, lower token bloat)
   */
  searchGraphRAG(workspaceId: string, query: string, kSeed = 2, maxHops = 2): RetrievalOutput {
    const t0 = performance.now();
    const seeds = this.searchHybrid(workspaceId, query, kSeed).hits;
    const nodesMap = new Map(this.listNodes(workspaceId).map((n) => [n.id, n]));
    const hitMap = new Map<string, SearchHit>();
    const causalPaths: CausalPath[] = [];

    for (const s of seeds) {
      hitMap.set(s.node.id, { ...s, method: 'graph', hop: 0, matchedVia: 'hybrid_seed' });
    }

    const seedIds = seeds.map((s) => s.node.id);
    if (seedIds.length > 0) {
      const placeholders = seedIds.map(() => '?').join(', ');
      const sql = `
        WITH RECURSIVE expand(seed_id, node_id, hop, path, rel_path) AS (
          SELECT id, id, 0, '|' || id || '|', ''
          FROM nodes
          WHERE workspace_id = ? AND id IN (${placeholders})
          UNION ALL
          SELECT
            ex.seed_id,
            g.next_id,
            ex.hop + 1,
            ex.path || g.next_id || '|',
            CASE WHEN ex.rel_path = '' THEN g.rel ELSE ex.rel_path || '>' || g.rel END
          FROM expand ex
          JOIN (
            SELECT source_id AS curr_id, target_id AS next_id, relation AS rel
            FROM edges WHERE workspace_id = ?
            UNION ALL
            SELECT target_id AS curr_id, source_id AS next_id, relation AS rel
            FROM edges WHERE workspace_id = ?
          ) g ON g.curr_id = ex.node_id
          WHERE ex.hop < ?
            AND instr(ex.path, '|' || g.next_id || '|') = 0
        )
        SELECT seed_id, node_id, MIN(hop) AS min_hop, path, rel_path
        FROM expand
        WHERE hop > 0
        GROUP BY node_id
        ORDER BY min_hop ASC, node_id ASC
        LIMIT 10
      `;

      const rows = this.queryRows(sql, [
        workspaceId,
        ...seedIds,
        workspaceId,
        workspaceId,
        maxHops,
      ]);

      for (const r of rows) {
        const nodeId = String(r.node_id);
        const node = nodesMap.get(nodeId);
        if (!node) continue;
        const hop = Number(r.min_hop);
        const rels = String(r.rel_path).split('>').filter(Boolean) as RelationType[];
        const pathIds = String(r.path).split('|').filter(Boolean);

        if (!hitMap.has(nodeId)) {
          const baseScore = hitMap.get(String(r.seed_id))?.score ?? 0.05;
          // Prioritize causal nodes (decisions, outcomes, blockers) over peripheral hops
          const typeBoost =
            node.type === 'outcome' || node.type === 'decision'
              ? 1.15
              : rels.includes('contradicts') || rels.includes('blocks')
                ? 1.2
                : 1.0;
          hitMap.set(nodeId, {
            node,
            score: Math.round((baseScore / (hop + 0.6)) * typeBoost * 1000) / 1000,
            method: 'graph',
            hop,
            matchedVia: `${String(r.seed_id)} --[${rels.join(' → ')}]--> ${nodeId}`,
          });
        }

        const labeled = pathIds
          .map((id) => {
            const n = nodesMap.get(id);
            return n ? `${n.id}(${n.title.slice(0, 22)})` : id;
          })
          .join(' → ');
        causalPaths.push({
          nodeIds: pathIds,
          relations: rels,
          summary: `${labeled} [${rels.join(', ')}]`,
        });
      }
    }

    const hits = Array.from(hitMap.values()).sort((a, b) => a.hop - b.hop || b.score - a.score);

    // Structured ontology context is compact (facts + typed relations instead of raw full-doc dumps)
    const nodeLines = hits.map((h) => {
      const firstLine = h.node.body.split('\n').find((l) => l.trim()) || '';
      const snippet = firstLine.slice(0, 110);
      return `- [${h.node.id}|${h.node.type}|${h.node.status}|hop=${h.hop}] ${h.node.title}: ${snippet}`;
    });
    const pathLines = causalPaths.slice(0, 6).map((p) => `- PATH: ${p.summary}`);
    const contextPreview = [
      '### Ontology Nodes',
      ...nodeLines,
      ...(pathLines.length ? ['\n### Causal Relations', ...pathLines] : []),
    ].join('\n');

    return {
      method: 'ontology_graphrag',
      hits,
      causalPaths: causalPaths.slice(0, 8),
      estimatedTokens: estimateTokens(contextPreview),
      latencyMs: Math.round((performance.now() - t0) * 100) / 100,
      contextPreview,
    };
  }

  compareRetrieval(workspaceId: string, query: string, kFlat = 4): ComparisonResult {
    const flat = this.searchHybrid(workspaceId, query, kFlat);
    const graph = this.searchGraphRAG(workspaceId, query, 2, 2);
    const flatSet = new Set(flat.hits.map((h) => h.node.id));
    const newlySurfaced = graph.hits.filter((h) => !flatSet.has(h.node.id));
    const graphIds = new Set(graph.hits.map((h) => h.node.id));
    const diag = this.runDiagnostics(workspaceId);
    const diagnosticsTriggered = diag.items.filter((d) =>
      d.nodeIds.some((id) => graphIds.has(id)),
    );

    return {
      query,
      flat,
      graph,
      newlySurfacedIds: newlySurfaced.map((h) => h.node.id),
      graphOnlyTypes: Array.from(new Set(newlySurfaced.map((h) => h.node.type))),
      diagnosticsTriggered,
    };
  }

  // --- AI / STRUCTURED NOTE INGESTION (PROPOSE -> HUMAN APPROVE -> COMMIT) ---

  proposeFromRawNote(workspaceId: string, title: string, rawText: string): ExtractionProposal {
    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const nodes: ProposedNode[] = [];
    const edges: ProposedEdge[] = [];

    const signalTemp = 'TMP-SIG-1';
    nodes.push({
      tempId: signalTemp,
      type: 'signal',
      title: title.trim() || 'Meeting / Research Signal',
      body: rawText.trim(),
      status: 'active',
      priority: 'medium',
      tags: ['ingested', 'meeting'],
    });

    const decisionPatterns = /(?:결정|의사결정|가설|방침|decision|decide|adr|方針|決定)\s*[:：\-]\s*(.+)/i;
    const issuePatterns = /(?:액션|할\s*일|이슈|태스크|todo|action|issue|task|課題|対応)\s*[:：\-]\s*(.+)/i;
    const riskPatterns = /(?:반박|리스크|우려|차단|블로킹|risk|blocker|contradict|懸念|ブロック)\s*[:：\-]\s*(.+)/i;
    const outcomePatterns = /(?:목표|지표|kpi|성과|outcome|metric|target|目標)\s*[:：\-]\s*(.+)/i;

    let decIdx = 0;
    let issIdx = 0;
    let outIdx = 0;
    let lastDecisionTemp: string | null = null;

    for (const line of lines) {
      const cleaned = line.replace(/^[-*•\d.)\s]+/, '').trim();
      const dm = cleaned.match(decisionPatterns);
      if (dm) {
        decIdx += 1;
        const tid = `TMP-DEC-${decIdx}`;
        lastDecisionTemp = tid;
        nodes.push({
          tempId: tid,
          type: 'decision',
          title: dm[1].trim(),
          body: `Extracted from "${title}":\n${cleaned}`,
          status: 'proposed',
          priority: 'high',
          tags: ['extracted'],
        });
        edges.push({
          sourceRef: signalTemp,
          targetRef: tid,
          relation: 'supports',
          note: 'Meeting signal supports extracted decision',
        });
        continue;
      }

      const im = cleaned.match(issuePatterns);
      if (im) {
        issIdx += 1;
        const tid = `TMP-ISS-${issIdx}`;
        nodes.push({
          tempId: tid,
          type: 'issue',
          title: im[1].trim(),
          body: `Action item from "${title}":\n${cleaned}`,
          status: 'todo',
          priority: /긴급|urgent|p0|즉시/i.test(cleaned) ? 'urgent' : 'high',
          tags: ['extracted'],
        });
        edges.push({
          sourceRef: lastDecisionTemp ?? signalTemp,
          targetRef: tid,
          relation: 'spawns',
          note: 'Spawned from ingested note',
        });
        continue;
      }

      const om = cleaned.match(outcomePatterns);
      if (om) {
        outIdx += 1;
        const tid = `TMP-OUT-${outIdx}`;
        nodes.push({
          tempId: tid,
          type: 'outcome',
          title: om[1].trim(),
          body: `Target KPI from "${title}":\n${cleaned}`,
          status: 'active',
          priority: 'high',
          tags: ['kpi', 'extracted'],
        });
        edges.push({
          sourceRef: lastDecisionTemp ?? signalTemp,
          targetRef: tid,
          relation: 'targets',
          note: 'Target outcome extracted from note',
        });
        continue;
      }

      const rm = cleaned.match(riskPatterns);
      if (rm && lastDecisionTemp) {
        edges.push({
          sourceRef: signalTemp,
          targetRef: lastDecisionTemp,
          relation: 'contradicts',
          note: rm[1].trim(),
        });
      }
    }

    // Link to any existing workspace nodes mentioned by ID or title / [[wikilink]]
    const existing = this.listNodes(workspaceId);
    const lowerRaw = rawText.toLowerCase();
    for (const ex of existing) {
      if (lowerRaw.includes(ex.id.toLowerCase()) || (ex.title.length >= 4 && lowerRaw.includes(ex.title.toLowerCase()))) {
        const isContradict = /반박|우려|충돌|위험|contradict|risk|懸念/i.test(rawText);
        edges.push({
          sourceRef: signalTemp,
          targetRef: ex.id,
          relation: ex.type === 'decision' && isContradict ? 'contradicts' : defaultRelationForTypes('signal', ex.type),
          note: `Auto-matched existing node ${ex.id}`,
        });
      }
    }

    return {
      sourceTitle: title,
      extractor: 'heuristic',
      nodes,
      edges,
      rationale: `Extracted ${nodes.length} node(s) and ${edges.length} typed relation(s) from raw note. Review before committing to SQLite graph.`,
    };
  }

  commitProposal(
    workspaceId: string,
    proposal: ExtractionProposal,
    actor = 'user',
    reason = 'Approved AI/Ingest ontology proposal',
  ): { createdNodes: OntologyNode[]; createdEdges: OntologyEdge[] } {
    const idMap = new Map<string, string>();
    const createdNodes: OntologyNode[] = [];
    const createdEdges: OntologyEdge[] = [];

    for (const pn of proposal.nodes) {
      const node = this.upsertNode({
        workspaceId,
        type: pn.type,
        title: pn.title,
        body: pn.body,
        status: pn.status,
        priority: pn.priority,
        tags: pn.tags,
        actor,
        reason,
        syncWikiLinks: false,
      });
      idMap.set(pn.tempId, node.id);
      createdNodes.push(node);
    }

    for (const pe of proposal.edges) {
      const src = idMap.get(pe.sourceRef) ?? pe.sourceRef;
      const tgt = idMap.get(pe.targetRef) ?? pe.targetRef;
      if (src === tgt) continue;
      if (!this.getNode(workspaceId, src) || !this.getNode(workspaceId, tgt)) continue;
      const edge = this.addEdge({
        workspaceId,
        sourceId: src,
        targetId: tgt,
        relation: pe.relation,
        note: pe.note,
        actor,
        reason,
      });
      createdEdges.push(edge);
    }

    return { createdNodes, createdEdges };
  }

  /**
   * Recommend past resolved items (nodes with meta.resolution) similar to the given node,
   * combining existing SQLite FTS5+Vector hybrid retrieval with shared #tags and 1-hop neighbors.
   */
  findSimilarResolutions(
    workspaceId: string,
    nodeId: string,
    limit = 3,
  ): { node: OntologyNode; resolution: string; score: number; sharedTags: string[] }[] {
    const target = this.getNode(workspaceId, nodeId);
    if (!target) return [];

    const candidates = this.listNodes(workspaceId).filter(
      (n) =>
        n.id !== nodeId &&
        typeof n.meta.resolution === 'string' &&
        n.meta.resolution.trim().length > 0,
    );
    if (candidates.length === 0) return [];

    const query = `${target.title} ${target.tags.join(' ')} ${target.body.slice(0, 200)}`.trim();
    const bm25Scores = new Map<string, number>();
    if (query) {
      for (const h of this.searchFlatBM25(workspaceId, query, 20).hits) {
        bm25Scores.set(h.node.id, h.score);
      }
    }
    const targetVec = query ? embedText(query) : null;

    const targetTags = new Set(target.tags.map((t) => t.toLowerCase()));
    const edges = this.listEdges(workspaceId);
    const neighborMap = new Map<string, Set<string>>();
    for (const e of edges) {
      if (!neighborMap.has(e.sourceId)) neighborMap.set(e.sourceId, new Set());
      if (!neighborMap.has(e.targetId)) neighborMap.set(e.targetId, new Set());
      neighborMap.get(e.sourceId)!.add(e.targetId);
      neighborMap.get(e.targetId)!.add(e.sourceId);
    }
    const targetNeighbors = neighborMap.get(nodeId) ?? new Set<string>();

    // ponytail: in-memory scan over resolved nodes; sufficient up to thousands of workspace items
    const scored = candidates
      .map((cand) => {
        const resolution = String(cand.meta.resolution).trim();
        const bm25 = bm25Scores.get(cand.id) ?? 0;
        const vecSim = targetVec
          ? cosineSimilarity(
              targetVec,
              embedText(`${cand.title} ${cand.tags.join(' ')} ${cand.body.slice(0, 200)} ${resolution}`),
            )
          : 0;
        const sharedTags = cand.tags.filter((t) => targetTags.has(t.toLowerCase()));
        let sharedNeighbors = 0;
        if (targetNeighbors.size > 0) {
          for (const nb of neighborMap.get(cand.id) ?? []) {
            if (targetNeighbors.has(nb)) sharedNeighbors += 1;
          }
        }
        const hasSignal = bm25 > 0 || vecSim >= 0.22 || sharedTags.length > 0 || sharedNeighbors > 0;
        const score = bm25 * 0.6 + vecSim * 0.5 + sharedTags.length * 0.25 + sharedNeighbors * 0.2;
        return { node: cand, resolution, score: Math.round(score * 1000) / 1000, sharedTags, hasSignal };
      })
      .filter((item) => item.hasSignal)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map(({ node, resolution, score, sharedTags }) => ({ node, resolution, score, sharedTags }));

    return scored;
  }

  // --- OBSIDIAN MARKDOWN VAULT EXPORT / IMPORT ---

  exportObsidianVault(workspaceId: string): { filename: string; content: string }[] {
    const nodes = this.listNodes(workspaceId);
    const edges = this.listEdges(workspaceId);

    return nodes.map((n) => {
      const outEdges = edges.filter((e) => e.sourceId === n.id);
      const safeTitle = n.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 48);
      const resolution =
        typeof n.meta.resolution === 'string' ? n.meta.resolution.replace(/\r?\n/g, ' ').trim() : '';
      const resolvedAt = typeof n.meta.resolvedAt === 'string' ? n.meta.resolvedAt : '';
      const frontmatter = [
        '---',
        `id: ${n.id}`,
        `type: ${n.type}`,
        `status: ${n.status}`,
        `priority: ${n.priority}`,
        `confidence: ${n.confidence}`,
        `tags: [${n.tags.join(', ')}]`,
        ...(resolution ? [`resolution: ${resolution}`] : []),
        ...(resolvedAt ? [`resolvedAt: ${resolvedAt}`] : []),
        '---',
      ].join('\n');

      const relationSection =
        outEdges.length > 0
          ? '\n\n## Ontology Links\n' +
            outEdges.map((e) => `- [[${e.relation}:${e.targetId}]]${e.note ? ` — ${e.note}` : ''}`).join('\n')
          : '';

      return {
        filename: `${n.id}_${safeTitle}.md`,
        content: `${frontmatter}\n\n# ${n.title}\n\n${n.body}${relationSection}\n`,
      };
    });
  }

  importObsidianVault(
    workspaceId: string,
    files: { filename: string; content: string }[],
    actor = 'user',
  ): { nodesImported: number; edgesSynced: number } {
    // Expand bundled KotoHub export files (`<!-- FILE: ... -->`) into individual markdown entries
    const expandedFiles: { filename: string; content: string }[] = [];
    for (const f of files) {
      if (/<!--\s*FILE:\s*.+?\s*-->/.test(f.content)) {
        const regex = /<!--\s*FILE:\s*(.+?)\s*-->\r?\n([\s\S]*?)(?=\r?\n---\r?\n+<!--\s*FILE:|$)/g;
        let match: RegExpExecArray | null;
        while ((match = regex.exec(f.content)) !== null) {
          expandedFiles.push({ filename: match[1].trim(), content: match[2].trim() });
        }
      } else {
        expandedFiles.push(f);
      }
    }

    const importedNodes: OntologyNode[] = [];

    for (const f of expandedFiles) {
      const fmMatch = f.content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
      const meta: Record<string, string> = {};
      let body = f.content.trim();

      if (fmMatch) {
        for (const line of fmMatch[1].split(/\r?\n/)) {
          const idx = line.indexOf(':');
          if (idx > 0) {
            meta[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
          }
        }
        body = fmMatch[2].trim();
      }

      const headingMatch = body.match(/^#\s+(.+)\r?\n?/);
      const title = headingMatch ? headingMatch[1].trim() : f.filename.replace(/\.md$/i, '');
      if (headingMatch) body = body.slice(headingMatch[0].length).trim();

      const validTypes: NodeType[] = ['signal', 'decision', 'issue', 'entity', 'outcome'];
      const type = validTypes.includes(meta.type as NodeType) ? (meta.type as NodeType) : 'signal';
      const tags = meta.tags
        ? meta.tags
            .replace(/^\[|\]$/g, '')
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean)
        : [];

      const extraMeta: Record<string, string | number | boolean> = {};
      if (meta.resolution) extraMeta.resolution = meta.resolution;
      if (meta.resolvedAt) extraMeta.resolvedAt = meta.resolvedAt;

      const node = this.upsertNode({
        id: meta.id || undefined,
        workspaceId,
        type,
        title,
        body,
        status: meta.status || undefined,
        priority: (['urgent', 'high', 'medium', 'low'].includes(meta.priority)
          ? meta.priority
          : 'medium') as Priority,
        confidence: meta.confidence ? Number(meta.confidence) : 80,
        tags,
        meta: Object.keys(extraMeta).length > 0 ? extraMeta : undefined,
        actor,
        reason: `Imported Obsidian markdown: ${f.filename}`,
        syncWikiLinks: false,
      });
      importedNodes.push(node);
    }

    let edgesSynced = 0;
    for (const node of importedNodes) {
      edgesSynced += this.syncWikiLinksForNode(node, actor).length;
    }

    return { nodesImported: importedNodes.length, edgesSynced };
  }
}
