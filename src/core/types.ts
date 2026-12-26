export type NodeType = 'signal' | 'decision' | 'issue' | 'entity' | 'outcome';

export type RelationType =
  | 'supports'
  | 'contradicts'
  | 'spawns'
  | 'blocks'
  | 'depends_on'
  | 'targets';

export type Priority = 'urgent' | 'high' | 'medium' | 'low';

export type WorkspacePresetId = 'po-pm' | 'kr-jp-bd' | 'eng-ax' | 'blank';

export interface OntologyNode {
  id: string;
  workspaceId: string;
  type: NodeType;
  title: string;
  body: string;
  status: string;
  priority: Priority;
  confidence: number; // 0..100
  tags: string[];
  meta: Record<string, string | number | boolean>;
  createdAt: string;
  updatedAt: string;
}

export interface OntologyEdge {
  id: string;
  workspaceId: string;
  sourceId: string;
  targetId: string;
  relation: RelationType;
  weight: number;
  note: string;
  createdAt: string;
}

export interface AuditEvent {
  id: number;
  workspaceId: string;
  eventType: string;
  actor: string;
  subjectId: string;
  payload: Record<string, unknown>;
  reason: string;
  createdAt: string;
}

export interface ImpactHit {
  node: OntologyNode;
  hop: number;
  pathIds: string[];
  relationChain: RelationType[];
  severity: 'critical' | 'high' | 'medium' | 'low';
}

export interface ImpactReport {
  root: OntologyNode;
  hits: ImpactHit[];
  affectedCounts: Record<NodeType, number>;
  affectedOutcomes: OntologyNode[];
  affectedOpenIssues: OntologyNode[];
  latencyMs: number;
}

export type DiagnosticKind =
  | 'ungrounded_issue'
  | 'unlinked_outcome'
  | 'contradicted_decision'
  | 'blocked_high_priority'
  | 'dependency_cycle'
  | 'orphan_signal';

export interface DiagnosticItem {
  id: string;
  kind: DiagnosticKind;
  severity: 'error' | 'warning' | 'info';
  title: string;
  detail: string;
  nodeIds: string[];
  recommendation: string;
}

export interface DiagnosticsReport {
  workspaceId: string;
  healthScore: number; // 0..100
  items: DiagnosticItem[];
  counts: Record<DiagnosticKind, number>;
  latencyMs: number;
}

export interface SearchHit {
  node: OntologyNode;
  score: number;
  method: 'bm25' | 'vector' | 'hybrid' | 'graph';
  hop: number;
  matchedVia?: string;
}

export interface CausalPath {
  nodeIds: string[];
  relations: RelationType[];
  summary: string;
}

export interface RetrievalOutput {
  method: 'flat_bm25' | 'flat_vector' | 'flat_hybrid' | 'ontology_graphrag';
  hits: SearchHit[];
  causalPaths: CausalPath[];
  estimatedTokens: number;
  latencyMs: number;
  contextPreview: string;
}

export interface ComparisonResult {
  query: string;
  flat: RetrievalOutput;
  graph: RetrievalOutput;
  newlySurfacedIds: string[];
  graphOnlyTypes: NodeType[];
  diagnosticsTriggered: DiagnosticItem[];
}

export interface ProposedNode {
  tempId: string;
  type: NodeType;
  title: string;
  body: string;
  status: string;
  priority: Priority;
  tags: string[];
}

export interface ProposedEdge {
  sourceRef: string; // tempId or existing node ID
  targetRef: string; // tempId or existing node ID
  relation: RelationType;
  note: string;
}

export interface ExtractionProposal {
  sourceTitle: string;
  extractor: 'heuristic' | 'ollama' | 'agy' | 'codex' | 'claude';
  nodes: ProposedNode[];
  edges: ProposedEdge[];
  rationale: string;
}

export interface WorkspacePresetMeta {
  id: WorkspacePresetId;
  name: string;
  badge: string;
  subtitle: string;
  targetRoles: string[];
}

export interface WorkspaceRecord {
  id: string;
  name: string;
  templateId: WorkspacePresetId;
  createdAt: string;
}
