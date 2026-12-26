import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Command,
  Database,
  Download,
  FileText,
  GitBranch,
  Layers,
  Link2,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { KernoDB } from '../core/db.js';
import { seedAllPresets, seedWorkspace, WORKSPACE_PRESETS } from '../core/presets.js';
import { parseWikiLinks } from '../core/text.js';
import type {
  AuditEvent,
  ComparisonResult,
  DiagnosticsReport,
  ExtractionProposal,
  ImpactReport,
  NodeType,
  OntologyEdge,
  OntologyNode,
  Priority,
  RelationType,
  WorkspacePresetId,
} from '../core/types.js';
import { EVAL_CASES, runBenchmarkSuite, type BenchmarkReport } from '../eval/benchmark.js';
import { OntologyGraph } from './OntologyGraph.js';
import { loadSavedSqliteBytes, saveSqliteBytes, triggerFileDownload } from './storage.js';

type ActiveTab = 'notes' | 'issues' | 'graph' | 'eval';

const TYPE_STYLES: Record<NodeType, { label: string; dot: string; badge: string }> = {
  signal: {
    label: 'Signal',
    dot: 'bg-sky-400',
    badge: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
  decision: {
    label: 'Decision',
    dot: 'bg-amber-400',
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  issue: {
    label: 'Issue',
    dot: 'bg-indigo-400',
    badge: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  },
  entity: {
    label: 'Entity',
    dot: 'bg-teal-400',
    badge: 'bg-teal-500/15 text-teal-300 border-teal-500/30',
  },
  outcome: {
    label: 'Outcome',
    dot: 'bg-emerald-400',
    badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
};

const ISSUE_COLUMNS = ['backlog', 'todo', 'in_progress', 'blocked', 'done'] as const;
const RELATIONS: RelationType[] = ['supports', 'contradicts', 'spawns', 'blocks', 'depends_on', 'targets'];
const PRIORITIES: Priority[] = ['urgent', 'high', 'medium', 'low'];

const SAMPLE_MEETING_NOTES: Record<WorkspacePresetId, { title: string; body: string }> = {
  'po-pm': {
    title: 'Q1 엔터프라이즈 고객 자문단 미팅 노트',
    body: [
      '참석: B2B 고객사 PM 4명, 제품팀',
      '결정: AI 인용 패널에 원문 PDF 하이라이트 점프 기능을 1분기 필수 스펙으로 확정',
      '이슈: 인라인 인용 클릭 시 원문 오프셋 하이라이트 컴포넌트 구현 (긴급)',
      '목표: AI 요약 신뢰도 만족도 85% 이상 달성',
      '참고: 기존 DEC-02 및 ISS-02 스펙과 직접 연결됨',
    ].join('\n'),
  },
  'kr-jp-bd': {
    title: '도쿄 파트너 B사 2차 技術プリセールス 회의록',
    body: [
      '참석: 파트너 B사 영업이사, SE 2명',
      '결정: 일본 금융권 고객용 온프레미스 컨테이너 배포 옵션을 파트너 표준 제안서에 추가',
      '이슈: 도쿄 리전 Helm Chart 및 일본어 보안 체크리스트 문서 패키징 (긴급)',
      '목표: 2분기 내 파트너 경유 신규 PoC 2건 수주',
      '참고: 기존 DEC-01 도쿄 리전 격리 및 ENT-02 파트너 채널과 연계',
    ].join('\n'),
  },
  'eng-ax': {
    title: '주간 AI 플랫폼 장애 회고 및 개선 회의',
    body: [
      '참석: AI플랫폼개발과, 보안팀, 인프라팀',
      '결정: OpenSearch 쿼리 타임아웃 2.5초 예산제 및 캐시 폴백 레이어 도입',
      '이슈: Hybrid Search 타임아웃 폴백 미들웨어 및 Grafana 경보 룰 추가 (긴급)',
      '목표: 전사 RAG 서비스 가용성 99.9% 유지',
      '참고: 기존 SIG-01 및 DEC-01 아키텍처 결정과 연계',
    ].join('\n'),
  },
  blank: {
    title: '신규 프로젝트 킥오프 노트',
    body: [
      '결정: 핵심 문제 1개에 집중해 2주 내 동작하는 MVP 출시',
      '이슈: 핵심 데이터 모델 및 사용자 플로우 구현 (긴급)',
      '목표: 첫 주 실사용자 피드백 10건 확보',
    ].join('\n'),
  },
};

export const App: React.FC = () => {
  const dbRef = useRef<KernoDB | null>(null);
  const [ready, setReady] = useState(false);
  const [sqliteVersion, setSqliteVersion] = useState('');
  const [workspaceId, setWorkspaceId] = useState<WorkspacePresetId>('po-pm');
  const [activeTab, setActiveTab] = useState<ActiveTab>('graph');
  const [tick, setTick] = useState(0);

  // Selection & Filters
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [noteTypeFilter, setNoteTypeFilter] = useState<NodeType | 'all'>('all');
  const [issueViewMode, setIssueViewMode] = useState<'board' | 'list'>('board');
  const [impactReport, setImpactReport] = useState<ImpactReport | null>(null);

  // Ask & Eval state
  const [askQuery, setAskQuery] = useState('');
  const [comparison, setComparison] = useState<ComparisonResult | null>(null);
  const [benchmark, setBenchmark] = useState<BenchmarkReport | null>(null);

  // Modals
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState('');
  const [ingestOpen, setIngestOpen] = useState(false);
  const [ingestTitle, setIngestTitle] = useState('');
  const [ingestRaw, setIngestRaw] = useState('');
  const [proposal, setProposal] = useState<ExtractionProposal | null>(null);

  // Quick Add Link form inside Notes Inspector
  const [newEdgeTarget, setNewEdgeTarget] = useState('');
  const [newEdgeRel, setNewEdgeRel] = useState<RelationType>('supports');

  // Toast banner
  const [toast, setToast] = useState<string | null>(null);
  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 2600);
  }, []);

  const persistAndRefresh = useCallback(async () => {
    const db = dbRef.current;
    if (!db) return;
    setTick((t) => t + 1);
    const bytes = db.exportBytes();
    await saveSqliteBytes(bytes);
  }, []);

  // Initialize SQLite 3.55 WASM + IndexedDB restore
  useEffect(() => {
    let mounted = true;
    (async () => {
      const saved = await loadSavedSqliteBytes();
      const db = await KernoDB.open(saved);
      if (db.listWorkspaces().length === 0) {
        seedAllPresets(db);
        await saveSqliteBytes(db.exportBytes());
      }
      if (!mounted) {
        db.close();
        return;
      }
      dbRef.current = db;
      setSqliteVersion(db.sqliteVersion);
      setReady(true);
      const initialNodes = db.listNodes('po-pm');
      if (initialNodes[0]) setSelectedId('DEC-02');
      setBenchmark(runBenchmarkSuite(db));
    })();
    return () => {
      mounted = false;
    };
  }, []);

  // Keyboard shortcuts (Cmd+K, 1-4 tabs, Esc)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
        setCmdQuery('');
        return;
      }
      if (e.key === 'Escape') {
        setCmdOpen(false);
        setIngestOpen(false);
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === '1') setActiveTab('notes');
      if (e.key === '2') setActiveTab('issues');
      if (e.key === '3') setActiveTab('graph');
      if (e.key === '4') setActiveTab('eval');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Derived data from SQLite
  const { nodes, edges, diagnostics, events } = useMemo(() => {
    const db = dbRef.current;
    if (!db || !ready) {
      return {
        nodes: [] as OntologyNode[],
        edges: [] as OntologyEdge[],
        diagnostics: null as DiagnosticsReport | null,
        events: [] as AuditEvent[],
      };
    }
    return {
      nodes: db.listNodes(workspaceId),
      edges: db.listEdges(workspaceId),
      diagnostics: db.runDiagnostics(workspaceId),
      events: db.listEvents(workspaceId, 30),
    };
  }, [ready, workspaceId, tick]);

  const nodesMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const selectedNode = selectedId ? nodesMap.get(selectedId) ?? null : null;

  const diagnosticNodeIds = useMemo(() => {
    const s = new Set<string>();
    diagnostics?.items.forEach((d) => d.nodeIds.forEach((id) => s.add(id)));
    return s;
  }, [diagnostics]);

  // Preset switch handler
  const handleSwitchWorkspace = (nextId: WorkspacePresetId) => {
    setWorkspaceId(nextId);
    setImpactReport(null);
    setComparison(null);
    const db = dbRef.current;
    if (db) {
      const wsNodes = db.listNodes(nextId);
      setSelectedId(wsNodes.find((n) => n.type === 'decision')?.id ?? wsNodes[0]?.id ?? null);
      const firstCase = EVAL_CASES.find((c) => c.workspaceId === nextId);
      setAskQuery(firstCase?.query ?? '');
    }
  };

  // Run default comparison when switching into eval tab
  useEffect(() => {
    const db = dbRef.current;
    if (!db || !ready || activeTab !== 'eval') return;
    if (!askQuery) {
      const sample = EVAL_CASES.find((c) => c.workspaceId === workspaceId) ?? EVAL_CASES[0];
      setAskQuery(sample.query);
      if (workspaceId !== 'blank') {
        setComparison(db.compareRetrieval(workspaceId, sample.query, 4));
      }
    }
  }, [activeTab, ready, workspaceId, askQuery]);

  // Mutations
  const handleCreateNode = async (type: NodeType, linkFrom?: { sourceId: string; relation: RelationType }) => {
    const db = dbRef.current;
    if (!db) return;
    const node = db.upsertNode({
      workspaceId,
      type,
      title: `새 ${TYPE_STYLES[type].label}`,
      body: linkFrom ? `파생 출처: [[${linkFrom.sourceId}]]\n\n내용을 입력하세요.` : '',
      reason: `Created ${type} via UI`,
      syncWikiLinks: false,
    });
    if (linkFrom) {
      db.addEdge({
        workspaceId,
        sourceId: linkFrom.sourceId,
        targetId: node.id,
        relation: linkFrom.relation,
        note: `Spawned from ${linkFrom.sourceId}`,
      });
    }
    setSelectedId(node.id);
    await persistAndRefresh();
    showToast(`${node.id} 생성 완료`);
  };

  const handleUpdateNode = async (
    id: string,
    patch: Partial<Pick<OntologyNode, 'title' | 'body' | 'status' | 'priority' | 'confidence' | 'tags'>>,
    reason = 'Updated in editor',
  ) => {
    const db = dbRef.current;
    const curr = nodesMap.get(id);
    if (!db || !curr) return;
    db.upsertNode({
      workspaceId,
      id,
      type: curr.type,
      title: patch.title ?? curr.title,
      body: patch.body ?? curr.body,
      status: patch.status ?? curr.status,
      priority: patch.priority ?? curr.priority,
      confidence: patch.confidence ?? curr.confidence,
      tags: patch.tags ?? curr.tags,
      reason,
      syncWikiLinks: patch.body !== undefined,
    });
    if (impactReport && impactReport.root.id === id) {
      setImpactReport(db.analyzeImpact(workspaceId, id, 4));
    }
    await persistAndRefresh();
  };

  const handleDeleteNode = async (id: string) => {
    const db = dbRef.current;
    if (!db) return;
    db.deleteNode(workspaceId, id, 'user', 'Deleted via UI');
    if (selectedId === id) setSelectedId(null);
    if (impactReport?.root.id === id) setImpactReport(null);
    await persistAndRefresh();
    showToast(`${id} 삭제됨 (Audit Log 기록)`);
  };

  const handleAddEdge = async () => {
    const db = dbRef.current;
    if (!db || !selectedNode || !newEdgeTarget || newEdgeTarget === selectedNode.id) return;
    db.addEdge({
      workspaceId,
      sourceId: selectedNode.id,
      targetId: newEdgeTarget,
      relation: newEdgeRel,
      note: 'Linked via Inspector',
    });
    setNewEdgeTarget('');
    await persistAndRefresh();
    showToast(`${selectedNode.id} --[${newEdgeRel}]--> ${newEdgeTarget}`);
  };

  const handleDeleteEdge = async (edgeId: string) => {
    const db = dbRef.current;
    if (!db) return;
    db.deleteEdge(workspaceId, edgeId);
    await persistAndRefresh();
  };

  const handleSimulateImpact = (nodeId: string) => {
    const db = dbRef.current;
    if (!db) return;
    setSelectedId(nodeId);
    setImpactReport(db.analyzeImpact(workspaceId, nodeId, 4));
    setActiveTab('graph');
  };

  const handleResetPreset = async () => {
    const db = dbRef.current;
    if (!db) return;
    seedWorkspace(db, workspaceId);
    setImpactReport(null);
    setComparison(null);
    const wsNodes = db.listNodes(workspaceId);
    setSelectedId(wsNodes.find((n) => n.type === 'decision')?.id ?? wsNodes[0]?.id ?? null);
    await persistAndRefresh();
    showToast(`'${workspaceId}' 프리셋 초기화 완료`);
  };

  const handleExportSqlite = () => {
    const db = dbRef.current;
    if (!db) return;
    const bytes = db.exportBytes();
    triggerFileDownload(`kerno-${workspaceId}.sqlite`, bytes as unknown as BlobPart, 'application/x-sqlite3');
    showToast('SQLite DB 파일 내보내기 완료');
  };

  const handleExportMarkdown = () => {
    const db = dbRef.current;
    if (!db) return;
    const files = db.exportObsidianVault(workspaceId);
    const bundled = files
      .map((f) => `<!-- FILE: ${f.filename} -->\n${f.content}`)
      .join('\n\n---\n\n');
    triggerFileDownload(`kerno-${workspaceId}-obsidian-vault.md`, bundled, 'text/markdown;charset=utf-8');
    showToast(`Obsidian 마크다운 ${files.length}개 노트 내보내기 완료`);
  };

  const handleImportMarkdownFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const db = dbRef.current;
    const file = e.target.files?.[0];
    if (!db || !file) return;
    const text = await file.text();
    const res = db.importObsidianVault(workspaceId, [{ filename: file.name, content: text }]);
    await persistAndRefresh();
    showToast(`${res.nodesImported}개 노트 / ${res.edgesSynced}개 링크 가져오기 완료`);
    e.target.value = '';
  };

  const handleRunAsk = (q?: string) => {
    const db = dbRef.current;
    const targetQ = (q ?? askQuery).trim();
    if (!db || !targetQ) return;
    setAskQuery(targetQ);
    setComparison(db.compareRetrieval(workspaceId, targetQ, 4));
  };

  const handleRunBenchmark = () => {
    const db = dbRef.current;
    if (!db) return;
    setBenchmark(runBenchmarkSuite(db));
    showToast('18개 멀티홉 시나리오 실측 벤치마크 완료');
  };

  const handleRunIngestProposal = () => {
    const db = dbRef.current;
    if (!db || !ingestRaw.trim()) return;
    setProposal(db.proposeFromRawNote(workspaceId, ingestTitle || '회의록 노트', ingestRaw));
  };

  const handleCommitProposal = async () => {
    const db = dbRef.current;
    if (!db || !proposal) return;
    const res = db.commitProposal(workspaceId, proposal, 'user', 'HITL approved meeting note ingestion');
    setProposal(null);
    setIngestOpen(false);
    setIngestTitle('');
    setIngestRaw('');
    if (res.createdNodes[0]) setSelectedId(res.createdNodes[0].id);
    setActiveTab('graph');
    await persistAndRefresh();
    showToast(`${res.createdNodes.length}개 노드 · ${res.createdEdges.length}개 관계 반영됨`);
  };

  const cmdMatches = useMemo(() => {
    const q = cmdQuery.trim().toLowerCase();
    if (!q) return nodes.slice(0, 10);
    return nodes
      .filter(
        (n) =>
          n.id.toLowerCase().includes(q) ||
          n.title.toLowerCase().includes(q) ||
          n.tags.some((t) => t.toLowerCase().includes(q)),
      )
      .slice(0, 12);
  }, [nodes, cmdQuery]);

  if (!ready) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#0B0D11] text-sm text-slate-400">
        <Database className="mr-2 h-4 w-4 animate-pulse text-indigo-400" />
        SQLite WASM Property Graph 초기화 중...
      </div>
    );
  }

  const currentPreset = WORKSPACE_PRESETS.find((p) => p.id === workspaceId)!;
  const issueNodes = nodes.filter((n) => n.type === 'issue');
  const filteredNotes = noteTypeFilter === 'all' ? nodes : nodes.filter((n) => n.type === noteTypeFilter);

  const incomingEdges = selectedNode ? edges.filter((e) => e.targetId === selectedNode.id) : [];
  const outgoingEdges = selectedNode ? edges.filter((e) => e.sourceId === selectedNode.id) : [];

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#0B0D11] text-[#E6E9F0]">
      {/* Top Bar */}
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-white/10 bg-[#10131A] px-3.5">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="flex h-6 w-6 items-center justify-center rounded-md bg-indigo-500/20 ring-1 ring-indigo-400/40">
              <Layers className="h-3.5 w-3.5 text-indigo-300" />
            </div>
            <span className="text-sm font-semibold tracking-tight text-white">Kerno</span>
            <span className="hidden rounded bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-slate-400 sm:inline">
              SQLite {sqliteVersion} WASM
            </span>
          </div>

          <div className="h-4 w-px bg-white/10" />

          {/* Preset Switcher */}
          <div className="flex items-center gap-1">
            {WORKSPACE_PRESETS.map((p) => (
              <button
                key={p.id}
                onClick={() => handleSwitchWorkspace(p.id)}
                className={`rounded-md px-2 py-1 text-xs transition ${
                  workspaceId === p.id
                    ? 'bg-indigo-500/20 font-medium text-indigo-200 ring-1 ring-indigo-400/40'
                    : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
                }`}
                title={p.subtitle}
              >
                {p.badge}
              </button>
            ))}
          </div>
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-2">
          {diagnostics && (
            <button
              onClick={() => setActiveTab('graph')}
              className={`flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium ${
                diagnostics.healthScore >= 80
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : diagnostics.healthScore >= 60
                    ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
              }`}
              title="Decision Hygiene Health Score"
            >
              <Activity className="h-3.5 w-3.5" />
              Health {diagnostics.healthScore}
              <span className="font-mono text-[10px] opacity-80">({diagnostics.items.length})</span>
            </button>
          )}

          <button
            onClick={() => {
              const sample = SAMPLE_MEETING_NOTES[workspaceId];
              setIngestTitle(sample.title);
              setIngestRaw(sample.body);
              setProposal(null);
              setIngestOpen(true);
            }}
            className="flex items-center gap-1.5 rounded-md bg-indigo-500/20 px-2.5 py-1 text-xs font-medium text-indigo-200 ring-1 ring-indigo-400/40 hover:bg-indigo-500/30"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Ingest Note</span>
          </button>

          <button
            onClick={() => {
              setCmdOpen(true);
              setCmdQuery('');
            }}
            className="flex items-center gap-1.5 rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1 text-xs text-slate-300 hover:bg-white/[0.07]"
          >
            <Command className="h-3 w-3" />
            <span className="hidden sm:inline">Cmd+K</span>
          </button>

          <button
            onClick={handleExportMarkdown}
            className="rounded-md border border-white/10 p-1.5 text-slate-400 hover:bg-white/5 hover:text-slate-200"
            title="Obsidian Markdown (.md) 내보내기"
          >
            <Download className="h-3.5 w-3.5" />
          </button>

          <label
            className="cursor-pointer rounded-md border border-white/10 p-1.5 text-slate-400 hover:bg-white/5 hover:text-slate-200"
            title="Obsidian Markdown (.md) 가져오기"
          >
            <Upload className="h-3.5 w-3.5" />
            <input type="file" accept=".md,.txt" className="hidden" onChange={handleImportMarkdownFile} />
          </label>

          <button
            onClick={handleExportSqlite}
            className="rounded-md border border-white/10 p-1.5 text-slate-400 hover:bg-white/5 hover:text-slate-200"
            title="SQLite DB (.sqlite) 다운로드"
          >
            <Database className="h-3.5 w-3.5" />
          </button>

          <button
            onClick={handleResetPreset}
            className="rounded-md border border-white/10 p-1.5 text-slate-400 hover:bg-white/5 hover:text-slate-200"
            title="현재 프리셋 초기화"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Main Workspace Body */}
      <div className="flex min-h-0 flex-1">
        {/* Left Navigation Rail */}
        <aside className="flex w-52 shrink-0 flex-col justify-between border-r border-white/10 bg-[#0E1117] p-2.5">
          <div className="space-y-4">
            <div className="rounded-md border border-white/5 bg-white/[0.02] p-2.5">
              <div className="text-xs font-semibold text-white">{currentPreset.name}</div>
              <div className="mt-1 text-[11px] leading-relaxed text-slate-400">{currentPreset.subtitle}</div>
            </div>

            <nav className="space-y-1">
              {[
                { id: 'notes' as const, label: 'Notes (Obsidian)', icon: FileText, key: '1' },
                { id: 'issues' as const, label: 'Issues (Linear)', icon: CheckCircle2, key: '2' },
                { id: 'graph' as const, label: 'Ontology & Impact', icon: GitBranch, key: '3' },
                { id: 'eval' as const, label: 'Ask & GraphRAG Eval', icon: Search, key: '4' },
              ].map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => setActiveTab(item.id)}
                    className={`flex w-full items-center justify-between rounded-md px-2.5 py-2 text-xs font-medium transition ${
                      active
                        ? 'bg-white/10 text-white'
                        : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Icon className="h-3.5 w-3.5" />
                      {item.label}
                    </span>
                    <span className="font-mono text-[10px] text-slate-500">{item.key}</span>
                  </button>
                );
              })}
            </nav>

            {/* Ontology Type Summary & Quick Create */}
            <div>
              <div className="mb-1.5 flex items-center justify-between px-1 text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
                <span>Ontology Types</span>
                <span>{nodes.length}</span>
              </div>
              <div className="space-y-1">
                {(['signal', 'decision', 'issue', 'entity', 'outcome'] as NodeType[]).map((t) => {
                  const count = nodes.filter((n) => n.type === t).length;
                  return (
                    <div
                      key={t}
                      className="flex items-center justify-between rounded px-2 py-1 text-xs text-slate-300 hover:bg-white/5"
                    >
                      <button
                        className="flex items-center gap-2"
                        onClick={() => {
                          setNoteTypeFilter(t);
                          setActiveTab('notes');
                        }}
                      >
                        <span className={`h-2 w-2 rounded-full ${TYPE_STYLES[t].dot}`} />
                        <span>{TYPE_STYLES[t].label}</span>
                        <span className="font-mono text-[10px] text-slate-500">{count}</span>
                      </button>
                      <button
                        onClick={() => handleCreateNode(t)}
                        className="rounded p-0.5 text-slate-500 hover:bg-white/10 hover:text-white"
                        title={`새 ${TYPE_STYLES[t].label} 추가`}
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="rounded-md border border-white/5 bg-white/[0.02] p-2 text-[10px] text-slate-500">
            <div className="flex justify-between">
              <span>Edges</span>
              <span className="font-mono text-slate-300">{edges.length}</span>
            </div>
            <div className="mt-0.5 flex justify-between">
              <span>Audit Events</span>
              <span className="font-mono text-slate-300">{events.length}</span>
            </div>
            <div className="mt-1 text-[9px] text-slate-500">Local-First IndexedDB 자동 저장</div>
          </div>
        </aside>

        {/* Main Content Area */}
        <main className="flex min-w-0 flex-1 overflow-hidden">
          {/* VIEW 1: NOTES (OBSIDIAN) */}
          {activeTab === 'notes' && (
            <div className="flex min-w-0 flex-1">
              {/* Node List */}
              <div className="flex w-72 shrink-0 flex-col border-r border-white/10 bg-[#0F1219]">
                <div className="flex flex-wrap gap-1 border-b border-white/10 p-2">
                  {(['all', 'signal', 'decision', 'issue', 'entity', 'outcome'] as const).map((f) => (
                    <button
                      key={f}
                      onClick={() => setNoteTypeFilter(f)}
                      className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                        noteTypeFilter === f
                          ? 'bg-indigo-500/25 text-indigo-200'
                          : 'text-slate-400 hover:bg-white/5'
                      }`}
                    >
                      {f === 'all' ? 'All' : TYPE_STYLES[f].label}
                    </button>
                  ))}
                </div>
                <div className="flex-1 overflow-y-auto p-1.5">
                  {filteredNotes.map((n) => (
                    <button
                      key={n.id}
                      onClick={() => setSelectedId(n.id)}
                      className={`mb-1 w-full rounded-md border p-2 text-left transition ${
                        selectedId === n.id
                          ? 'border-indigo-400/40 bg-indigo-500/10'
                          : 'border-transparent hover:bg-white/[0.04]'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-1.5 font-mono text-[10px] text-slate-400">
                          <span className={`h-1.5 w-1.5 rounded-full ${TYPE_STYLES[n.type].dot}`} />
                          {n.id}
                        </span>
                        <span className="text-[10px] text-slate-500">{n.status}</span>
                      </div>
                      <div className="mt-0.5 truncate text-xs font-medium text-slate-200">{n.title}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Markdown Editor + Wikilinks */}
              <div className="flex min-w-0 flex-1 flex-col bg-[#0B0D11]">
                {selectedNode ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${TYPE_STYLES[selectedNode.type].badge}`}
                        >
                          {selectedNode.id} · {TYPE_STYLES[selectedNode.type].label}
                        </span>
                        <select
                          value={selectedNode.status}
                          onChange={(e) => handleUpdateNode(selectedNode.id, { status: e.target.value }, 'Changed status')}
                          className="rounded border border-white/10 bg-[#141821] px-2 py-0.5 text-xs text-slate-200"
                        >
                          {['active', 'proposed', 'accepted', 'contested', 'deprecated', 'backlog', 'todo', 'in_progress', 'blocked', 'done', 'at_risk', 'achieved'].map(
                            (st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ),
                          )}
                        </select>
                        <select
                          value={selectedNode.priority}
                          onChange={(e) =>
                            handleUpdateNode(selectedNode.id, { priority: e.target.value as Priority }, 'Changed priority')
                          }
                          className="rounded border border-white/10 bg-[#141821] px-2 py-0.5 text-xs text-slate-200"
                        >
                          {PRIORITIES.map((p) => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {selectedNode.type === 'signal' && (
                          <button
                            onClick={() =>
                              handleCreateNode('decision', { sourceId: selectedNode.id, relation: 'supports' })
                            }
                            className="rounded bg-amber-500/15 px-2 py-1 text-[11px] font-medium text-amber-300 hover:bg-amber-500/25"
                          >
                            + Spawn Decision
                          </button>
                        )}
                        {(selectedNode.type === 'decision' || selectedNode.type === 'signal') && (
                          <button
                            onClick={() =>
                              handleCreateNode('issue', { sourceId: selectedNode.id, relation: 'spawns' })
                            }
                            className="rounded bg-indigo-500/15 px-2 py-1 text-[11px] font-medium text-indigo-300 hover:bg-indigo-500/25"
                          >
                            + Spawn Issue
                          </button>
                        )}
                        <button
                          onClick={() => handleSimulateImpact(selectedNode.id)}
                          className="flex items-center gap-1 rounded bg-rose-500/15 px-2 py-1 text-[11px] font-medium text-rose-300 hover:bg-rose-500/25"
                        >
                          <Zap className="h-3 w-3" /> What-if Impact
                        </button>
                        <button
                          onClick={() => handleDeleteNode(selectedNode.id)}
                          className="rounded p-1 text-slate-500 hover:bg-rose-500/15 hover:text-rose-300"
                          title="노드 삭제"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="flex-1 overflow-y-auto p-5">
                      <input
                        value={selectedNode.title}
                        onChange={(e) => handleUpdateNode(selectedNode.id, { title: e.target.value })}
                        className="w-full bg-transparent text-xl font-semibold text-white outline-none"
                        placeholder="제목 입력..."
                      />
                      <div className="mt-2 text-[11px] text-slate-500">
                        팁: 본문에 <code className="text-indigo-300">[[supports:DEC-01]]</code> 또는{' '}
                        <code className="text-rose-300">[[contradicts:DEC-03]]</code>를 입력하면 SQLite 그래프 엣지가 자동 동기화됩니다.
                      </div>
                      <textarea
                        value={selectedNode.body}
                        onChange={(e) => handleUpdateNode(selectedNode.id, { body: e.target.value })}
                        rows={10}
                        className="mt-3 w-full rounded-lg border border-white/10 bg-[#11151E] p-3.5 font-mono text-xs leading-relaxed text-slate-200 outline-none focus:border-indigo-400/50"
                        placeholder="마크다운 노트와 [[wikilink]]를 입력하세요..."
                      />

                      {/* Parsed Wikilinks Preview */}
                      {parseWikiLinks(selectedNode.body).length > 0 && (
                        <div className="mt-3 rounded-lg border border-white/10 bg-[#10141C] p-3">
                          <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                            Parsed Obsidian Wikilinks
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {parseWikiLinks(selectedNode.body).map((wl, i) => (
                              <button
                                key={`${wl.raw}-${i}`}
                                onClick={() => {
                                  const match = nodes.find(
                                    (n) =>
                                      n.id.toLowerCase() === wl.target.toLowerCase() ||
                                      n.title.toLowerCase() === wl.target.toLowerCase(),
                                  );
                                  if (match) setSelectedId(match.id);
                                }}
                                className="rounded border border-indigo-400/30 bg-indigo-500/10 px-2 py-0.5 font-mono text-[11px] text-indigo-200 hover:bg-indigo-500/20"
                              >
                                {wl.relation ? `${wl.relation}:` : ''}
                                {wl.target}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="flex flex-1 items-center justify-center text-xs text-slate-500">
                    왼쪽에서 노트를 선택하거나 새 노드를 생성하세요.
                  </div>
                )}
              </div>

              {/* Right Backlinks & Relation Panel */}
              <div className="w-72 shrink-0 overflow-y-auto border-l border-white/10 bg-[#0F1219] p-3">
                <div className="text-xs font-semibold text-slate-200">Ontology Relations</div>
                {selectedNode && (
                  <div className="mt-2.5 space-y-2 rounded-md border border-white/10 bg-[#141822] p-2.5">
                    <div className="text-[10px] font-medium text-slate-400">새 관계 연결 ({selectedNode.id} →)</div>
                    <select
                      value={newEdgeRel}
                      onChange={(e) => setNewEdgeRel(e.target.value as RelationType)}
                      className="w-full rounded border border-white/10 bg-[#0B0D11] px-2 py-1 text-xs text-slate-200"
                    >
                      {RELATIONS.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                    <select
                      value={newEdgeTarget}
                      onChange={(e) => setNewEdgeTarget(e.target.value)}
                      className="w-full rounded border border-white/10 bg-[#0B0D11] px-2 py-1 text-xs text-slate-200"
                    >
                      <option value="">대상 노드 선택...</option>
                      {nodes
                        .filter((n) => n.id !== selectedNode.id)
                        .map((n) => (
                          <option key={n.id} value={n.id}>
                            {n.id} · {n.title.slice(0, 26)}
                          </option>
                        ))}
                    </select>
                    <button
                      onClick={handleAddEdge}
                      disabled={!newEdgeTarget}
                      className="flex w-full items-center justify-center gap-1 rounded bg-indigo-500/25 py-1 text-xs font-medium text-indigo-200 hover:bg-indigo-500/35 disabled:opacity-40"
                    >
                      <Link2 className="h-3 w-3" /> Link Edge
                    </button>
                  </div>
                )}

                <div className="mt-4">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Outgoing ({outgoingEdges.length})
                  </div>
                  <div className="mt-1.5 space-y-1.5">
                    {outgoingEdges.map((e) => {
                      const target = nodesMap.get(e.targetId);
                      return (
                        <div
                          key={e.id}
                          className="flex items-start justify-between rounded border border-white/5 bg-white/[0.02] p-2 text-xs"
                        >
                          <button onClick={() => setSelectedId(e.targetId)} className="text-left">
                            <span className="font-mono text-[10px] text-indigo-300">{e.relation}</span>
                            <div className="font-medium text-slate-200">
                              {e.targetId} {target?.title.slice(0, 24)}
                            </div>
                          </button>
                          <button
                            onClick={() => handleDeleteEdge(e.id)}
                            className="text-slate-500 hover:text-rose-400"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="mt-4">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Backlinks / Incoming ({incomingEdges.length})
                  </div>
                  <div className="mt-1.5 space-y-1.5">
                    {incomingEdges.map((e) => {
                      const src = nodesMap.get(e.sourceId);
                      return (
                        <button
                          key={e.id}
                          onClick={() => setSelectedId(e.sourceId)}
                          className="w-full rounded border border-white/5 bg-white/[0.02] p-2 text-left text-xs hover:bg-white/5"
                        >
                          <span className="font-mono text-[10px] text-emerald-300">← {e.relation}</span>
                          <div className="font-medium text-slate-200">
                            {e.sourceId} {src?.title.slice(0, 24)}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* VIEW 2: ISSUES (LINEAR BOARD & LIST) */}
          {activeTab === 'issues' && (
            <div className="flex min-w-0 flex-1 flex-col p-4">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-white">Linear Execution Board</h2>
                  <p className="text-xs text-slate-400">
                    각 이슈에 연결된 Decision·Signal·Outcome 및 근거 누락/블로킹 경고가 자동 표시됩니다.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <div className="flex rounded-md border border-white/10 bg-[#121620] p-0.5 text-xs">
                    <button
                      onClick={() => setIssueViewMode('board')}
                      className={`rounded px-2.5 py-1 ${issueViewMode === 'board' ? 'bg-white/10 text-white' : 'text-slate-400'}`}
                    >
                      Board
                    </button>
                    <button
                      onClick={() => setIssueViewMode('list')}
                      className={`rounded px-2.5 py-1 ${issueViewMode === 'list' ? 'bg-white/10 text-white' : 'text-slate-400'}`}
                    >
                      List
                    </button>
                  </div>
                  <button
                    onClick={() => handleCreateNode('issue')}
                    className="flex items-center gap-1 rounded-md bg-indigo-500/25 px-2.5 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-500/35"
                  >
                    <Plus className="h-3.5 w-3.5" /> New Issue
                  </button>
                </div>
              </div>

              {issueViewMode === 'board' ? (
                <div className="grid min-h-0 flex-1 grid-cols-5 gap-3 overflow-x-auto">
                  {ISSUE_COLUMNS.map((col) => {
                    const colIssues = issueNodes.filter((n) => n.status === col);
                    return (
                      <div
                        key={col}
                        className="flex min-w-[210px] flex-col rounded-lg border border-white/10 bg-[#10131B]"
                      >
                        <div className="flex items-center justify-between border-b border-white/5 px-3 py-2 text-xs font-medium text-slate-300">
                          <span className="uppercase tracking-wider">{col.replace('_', ' ')}</span>
                          <span className="font-mono text-[10px] text-slate-500">{colIssues.length}</span>
                        </div>
                        <div className="flex-1 space-y-2 overflow-y-auto p-2">
                          {colIssues.map((iss) => {
                            const parents = edges.filter((e) => e.targetId === iss.id);
                            const outs = edges.filter((e) => e.sourceId === iss.id && nodesMap.get(e.targetId)?.type === 'outcome');
                            const hasDiag = diagnosticNodeIds.has(iss.id);
                            return (
                              <div
                                key={iss.id}
                                className={`rounded-md border p-2.5 transition ${
                                  hasDiag
                                    ? 'border-rose-500/40 bg-[#171520]'
                                    : 'border-white/10 bg-[#151923] hover:border-indigo-400/40'
                                }`}
                              >
                                <div className="flex items-center justify-between">
                                  <button
                                    onClick={() => {
                                      setSelectedId(iss.id);
                                      setActiveTab('notes');
                                    }}
                                    className="font-mono text-[10px] font-semibold text-indigo-300 hover:underline"
                                  >
                                    {iss.id}
                                  </button>
                                  <span
                                    className={`rounded px-1.5 py-0.5 font-mono text-[9px] uppercase ${
                                      iss.priority === 'urgent'
                                        ? 'bg-rose-500/20 text-rose-300'
                                        : iss.priority === 'high'
                                          ? 'bg-amber-500/20 text-amber-300'
                                          : 'bg-white/5 text-slate-400'
                                    }`}
                                  >
                                    {iss.priority}
                                  </span>
                                </div>
                                <div className="mt-1 text-xs font-medium text-slate-100">{iss.title}</div>

                                {/* Ontology Provenance Badges */}
                                <div className="mt-2 flex flex-wrap gap-1">
                                  {parents.length > 0 ? (
                                    parents.slice(0, 2).map((p) => (
                                      <span
                                        key={p.id}
                                        className="rounded bg-white/5 px-1.5 py-0.5 font-mono text-[9px] text-slate-300"
                                      >
                                        {p.sourceId} ({p.relation})
                                      </span>
                                    ))
                                  ) : (
                                    <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[9px] text-rose-300">
                                      ⚠ 근거 미연결
                                    </span>
                                  )}
                                  {outs.map((o) => (
                                    <span
                                      key={o.id}
                                      className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[9px] text-emerald-300"
                                    >
                                      → {o.targetId}
                                    </span>
                                  ))}
                                </div>

                                <div className="mt-2.5 flex items-center justify-between border-t border-white/5 pt-2">
                                  <select
                                    value={iss.status}
                                    onChange={(e) => handleUpdateNode(iss.id, { status: e.target.value }, 'Moved on Linear board')}
                                    className="rounded bg-[#0B0D11] px-1.5 py-0.5 text-[10px] text-slate-300"
                                  >
                                    {ISSUE_COLUMNS.map((s) => (
                                      <option key={s} value={s}>
                                        {s}
                                      </option>
                                    ))}
                                  </select>
                                  <button
                                    onClick={() => handleSimulateImpact(iss.id)}
                                    className="text-[10px] text-slate-400 hover:text-amber-300"
                                  >
                                    Impact →
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="flex-1 overflow-auto rounded-lg border border-white/10 bg-[#10131B]">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-white/10 bg-white/[0.02] text-[10px] uppercase text-slate-400">
                      <tr>
                        <th className="px-3 py-2">ID</th>
                        <th className="px-3 py-2">Title</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2">Priority</th>
                        <th className="px-3 py-2">Ontology Provenance</th>
                        <th className="px-3 py-2">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {issueNodes.map((iss) => {
                        const parents = edges.filter((e) => e.targetId === iss.id);
                        return (
                          <tr key={iss.id} className="hover:bg-white/[0.03]">
                            <td className="px-3 py-2 font-mono text-indigo-300">{iss.id}</td>
                            <td className="px-3 py-2 font-medium text-slate-100">{iss.title}</td>
                            <td className="px-3 py-2">
                              <select
                                value={iss.status}
                                onChange={(e) => handleUpdateNode(iss.id, { status: e.target.value })}
                                className="rounded bg-[#0B0D11] px-2 py-0.5 text-xs"
                              >
                                {ISSUE_COLUMNS.map((s) => (
                                  <option key={s} value={s}>
                                    {s}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="px-3 py-2 font-mono uppercase">{iss.priority}</td>
                            <td className="px-3 py-2">
                              {parents.length > 0 ? (
                                parents.map((p) => `${p.sourceId}(${p.relation})`).join(', ')
                              ) : (
                                <span className="text-rose-300">⚠ Ungrounded</span>
                              )}
                            </td>
                            <td className="px-3 py-2">
                              <button
                                onClick={() => handleSimulateImpact(iss.id)}
                                className="text-amber-300 hover:underline"
                              >
                                What-if
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* VIEW 3: ONTOLOGY GRAPH + WHAT-IF IMPACT + HYGIENE DIAGNOSTICS */}
          {activeTab === 'graph' && (
            <div className="flex min-w-0 flex-1">
              <div className="flex min-w-0 flex-1 flex-col p-3">
                {/* Graph Toolbar */}
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-white">Causal Ontology Graph</span>
                    <span className="text-[11px] text-slate-400">
                      노드 클릭 → What-if 변경 영향도(SQL WITH RECURSIVE) 시뮬레이션
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {selectedNode && (
                      <button
                        onClick={() => handleSimulateImpact(selectedNode.id)}
                        className="flex items-center gap-1.5 rounded-md bg-amber-500/20 px-2.5 py-1 text-xs font-medium text-amber-200 ring-1 ring-amber-400/40 hover:bg-amber-500/30"
                      >
                        <Zap className="h-3.5 w-3.5" />
                        Simulate What-If on {selectedNode.id}
                      </button>
                    )}
                    {impactReport && (
                      <button
                        onClick={() => setImpactReport(null)}
                        className="rounded-md border border-white/10 px-2 py-1 text-xs text-slate-300 hover:bg-white/5"
                      >
                        Clear Impact
                      </button>
                    )}
                  </div>
                </div>

                {/* Impact Summary Banner */}
                {impactReport && (
                  <div className="mb-2.5 rounded-lg border border-amber-500/30 bg-amber-500/[0.07] p-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-medium text-amber-200">
                        ⚡ What-If Impact from <span className="font-mono">{impactReport.root.id}</span> (
                        {impactReport.root.title})
                      </div>
                      <span className="font-mono text-[10px] text-amber-300/80">
                        SQL CTE {impactReport.latencyMs}ms · 총 {impactReport.hits.length}개 노드 영향
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-2 text-[11px] text-slate-300">
                      <span>Open Issues: <strong className="text-indigo-300">{impactReport.affectedOpenIssues.length}</strong></span>
                      <span>Outcomes(KPI): <strong className="text-emerald-300">{impactReport.affectedOutcomes.length}</strong></span>
                      {impactReport.hits.slice(0, 5).map((h) => (
                        <span key={h.node.id} className="rounded bg-black/30 px-1.5 py-0.5 font-mono text-[10px]">
                          H{h.hop}:{h.node.id}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Interactive SVG Graph */}
                <div className="min-h-0 flex-1">
                  <OntologyGraph
                    nodes={nodes}
                    edges={edges}
                    selectedId={selectedId}
                    impactReport={impactReport}
                    diagnosticNodeIds={diagnosticNodeIds}
                    onSelect={(id) => setSelectedId(id)}
                  />
                </div>
              </div>

              {/* Right Diagnostics & Audit Log Sidebar */}
              <div className="flex w-80 shrink-0 flex-col border-l border-white/10 bg-[#0F1219]">
                {/* Selected Node Quick Card */}
                {selectedNode && (
                  <div className="border-b border-white/10 p-3">
                    <div className="flex items-center justify-between">
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${TYPE_STYLES[selectedNode.type].badge}`}
                      >
                        {selectedNode.id}
                      </span>
                      <button
                        onClick={() => setActiveTab('notes')}
                        className="text-[11px] text-indigo-300 hover:underline"
                      >
                        Open Note →
                      </button>
                    </div>
                    <div className="mt-1.5 text-xs font-semibold text-white">{selectedNode.title}</div>
                    <p className="mt-1 line-clamp-3 text-[11px] leading-relaxed text-slate-400">
                      {selectedNode.body || '(내용 없음)'}
                    </p>
                  </div>
                )}

                {/* Decision Hygiene Diagnostics */}
                <div className="flex-1 overflow-y-auto p-3">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-white">
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                      Decision Hygiene ({diagnostics?.items.length ?? 0})
                    </span>
                    <span className="font-mono text-[10px] text-slate-500">
                      {diagnostics?.latencyMs ?? 0}ms
                    </span>
                  </div>

                  <div className="mt-2 space-y-2">
                    {diagnostics?.items.map((d) => (
                      <button
                        key={d.id}
                        onClick={() => {
                          if (d.nodeIds[0]) {
                            setSelectedId(d.nodeIds[0]);
                            handleSimulateImpact(d.nodeIds[0]);
                          }
                        }}
                        className={`w-full rounded-md border p-2.5 text-left transition ${
                          d.severity === 'error'
                            ? 'border-rose-500/35 bg-rose-500/[0.08] hover:bg-rose-500/15'
                            : d.severity === 'warning'
                              ? 'border-amber-500/35 bg-amber-500/[0.07] hover:bg-amber-500/15'
                              : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.06]'
                        }`}
                      >
                        <div className="text-[11px] font-semibold text-slate-100">{d.title}</div>
                        <div className="mt-0.5 text-[10px] leading-relaxed text-slate-400">{d.detail}</div>
                        <div className="mt-1 text-[10px] text-indigo-300">→ {d.recommendation}</div>
                      </button>
                    ))}
                    {diagnostics?.items.length === 0 && (
                      <div className="rounded-md border border-emerald-500/20 bg-emerald-500/5 p-3 text-xs text-emerald-300">
                        모든 의사결정과 이슈가 근거·목표 KPI와 깔끔하게 연결되어 있습니다.
                      </div>
                    )}
                  </div>

                  {/* Append-Only Event Log */}
                  <div className="mt-5">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Append-Only Audit Trail ({events.length})
                    </div>
                    <div className="mt-1.5 space-y-1">
                      {events.slice(0, 10).map((ev) => (
                        <div
                          key={ev.id}
                          className="rounded border border-white/5 bg-white/[0.02] px-2 py-1.5 text-[10px]"
                        >
                          <div className="flex items-center justify-between gap-2 font-mono text-slate-400">
                            <span className="shrink-0 text-indigo-300">{ev.eventType}</span>
                            <span className="truncate text-right" title={ev.subjectId}>
                              {ev.subjectId}
                            </span>
                          </div>
                          <div className="truncate text-slate-500">{ev.reason}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* VIEW 4: ASK & GRAPHRAG EVAL */}
          {activeTab === 'eval' && (
            <div className="flex-1 overflow-y-auto p-5">
              <div className="mx-auto max-w-6xl space-y-6">
                {/* Interactive Side-by-Side Query Playground */}
                <section className="rounded-xl border border-white/10 bg-[#10141D] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-white">
                        Live Retrieval Comparison: Flat Hybrid (BM25+Vector) vs Ontology GraphRAG
                      </h2>
                      <p className="text-xs text-slate-400">
                        동일한 멀티홉 질문에 대해 일반 검색과 온톨로지 그래프 탐색(SQL WITH RECURSIVE)의 차이를 실시간 비교합니다.
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 flex gap-2">
                    <input
                      value={askQuery}
                      onChange={(e) => setAskQuery(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleRunAsk()}
                      placeholder="멀티홉 전략/제품/장애 질문을 입력하세요..."
                      className="flex-1 rounded-md border border-white/10 bg-[#0B0D11] px-3 py-2 text-xs text-white outline-none focus:border-indigo-400/50"
                    />
                    <button
                      onClick={() => handleRunAsk()}
                      className="flex items-center gap-1.5 rounded-md bg-indigo-500 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-400"
                    >
                      <Search className="h-3.5 w-3.5" /> Compare
                    </button>
                  </div>

                  {/* Quick Sample Questions */}
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {EVAL_CASES.filter((c) => c.workspaceId === workspaceId)
                      .slice(0, 3)
                      .map((c) => (
                        <button
                          key={c.id}
                          onClick={() => handleRunAsk(c.query)}
                          className="rounded-full border border-white/10 bg-white/[0.03] px-2.5 py-1 text-[11px] text-slate-300 hover:border-indigo-400/40 hover:text-white"
                        >
                          {c.query}
                        </button>
                      ))}
                  </div>

                  {comparison && (
                    <div className="mt-4 grid gap-4 md:grid-cols-2">
                      {/* Flat Hybrid Column */}
                      <div className="rounded-lg border border-white/10 bg-[#0B0D11] p-3.5">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-slate-300">
                            Flat Hybrid (BM25 + Vector RRF)
                          </span>
                          <span className="font-mono text-[10px] text-slate-500">
                            {comparison.flat.hits.length} hits · {comparison.flat.estimatedTokens} tok ·{' '}
                            {comparison.flat.latencyMs}ms
                          </span>
                        </div>
                        <div className="mt-2.5 space-y-1.5">
                          {comparison.flat.hits.map((h) => (
                            <div
                              key={h.node.id}
                              className="rounded border border-white/5 bg-white/[0.02] p-2 text-xs"
                            >
                              <div className="flex justify-between font-mono text-[10px]">
                                <span className="text-slate-300">
                                  {h.node.id} ({h.node.type})
                                </span>
                                <span className="text-slate-500">score {h.score}</span>
                              </div>
                              <div className="mt-0.5 text-slate-200">{h.node.title}</div>
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Ontology GraphRAG Column */}
                      <div className="rounded-lg border border-indigo-500/35 bg-indigo-500/[0.05] p-3.5">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-indigo-200">
                            Ontology GraphRAG (Hybrid + Recursive CTE)
                          </span>
                          <span className="font-mono text-[10px] text-indigo-300">
                            {comparison.graph.hits.length} hits (+{comparison.newlySurfacedIds.length} new) ·{' '}
                            {comparison.graph.estimatedTokens} tok · {comparison.graph.latencyMs}ms
                          </span>
                        </div>
                        <div className="mt-2.5 space-y-1.5">
                          {comparison.graph.hits.map((h) => {
                            const isNew = comparison.newlySurfacedIds.includes(h.node.id);
                            return (
                              <div
                                key={h.node.id}
                                className={`rounded border p-2 text-xs ${
                                  isNew
                                    ? 'border-emerald-500/35 bg-emerald-500/[0.08]'
                                    : 'border-white/10 bg-[#0B0D11]/80'
                                }`}
                              >
                                <div className="flex justify-between font-mono text-[10px]">
                                  <span className="text-indigo-200">
                                    {h.node.id} ({h.node.type}) · H{h.hop}
                                  </span>
                                  {isNew && <span className="text-emerald-300">+ Graph Discovered</span>}
                                </div>
                                <div className="mt-0.5 text-slate-100">{h.node.title}</div>
                                {h.matchedVia && h.hop > 0 && (
                                  <div className="mt-0.5 font-mono text-[9px] text-slate-400">
                                    via {h.matchedVia}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}
                </section>

                {/* 18-Case Automated Benchmark Scorecard */}
                <section className="rounded-xl border border-white/10 bg-[#10141D] p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="text-sm font-semibold text-white">
                        18-Case Multi-Hop Benchmark Scorecard (All 3 Presets: PO/PM · KR-JP BD · Eng/AX)
                      </h2>
                      <p className="text-xs text-slate-400">
                        브라우저 SQLite {sqliteVersion} WASM에서 실시간 실행된 정량 평가 결과 (CLI <code className="text-indigo-300">npm run eval</code>과 동일 스위트).
                      </p>
                    </div>
                    <button
                      onClick={handleRunBenchmark}
                      className="flex items-center gap-1.5 rounded-md border border-indigo-400/40 bg-indigo-500/20 px-3 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-500/30"
                    >
                      <Activity className="h-3.5 w-3.5" /> Re-run 18-Case Eval
                    </button>
                  </div>

                  {benchmark && (
                    <div className="mt-4 overflow-x-auto rounded-lg border border-white/10">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-white/10 bg-[#0B0D11] text-[10px] uppercase text-slate-400">
                          <tr>
                            <th className="px-3.5 py-2.5">Retrieval Strategy</th>
                            <th className="px-3.5 py-2.5 text-right">Multi-Hop Recall</th>
                            <th className="px-3.5 py-2.5 text-right">Critical Hop Recall</th>
                            <th className="px-3.5 py-2.5 text-right">Full Chain Hit (≥75%)</th>
                            <th className="px-3.5 py-2.5 text-right">Avg Context Tokens</th>
                            <th className="px-3.5 py-2.5 text-right">P95 Latency</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/5 bg-[#0D1017]">
                          {benchmark.summaries.map((s) => {
                            const isGraph = s.method === 'ontology_graphrag';
                            return (
                              <tr key={s.method} className={isGraph ? 'bg-indigo-500/10 font-medium text-white' : 'text-slate-300'}>
                                <td className="px-3.5 py-2.5">{s.label}</td>
                                <td className="px-3.5 py-2.5 text-right font-mono">
                                  {(s.avgNodeRecall * 100).toFixed(1)}%
                                </td>
                                <td className="px-3.5 py-2.5 text-right font-mono">
                                  {(s.criticalHopRecall * 100).toFixed(1)}%
                                </td>
                                <td className="px-3.5 py-2.5 text-right font-mono">
                                  {(s.fullChainHitRate * 100).toFixed(1)}%
                                </td>
                                <td className="px-3.5 py-2.5 text-right font-mono">{s.avgTokens}</td>
                                <td className="px-3.5 py-2.5 text-right font-mono">{s.p95LatencyMs} ms</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Cmd+K Command Palette Modal */}
      {cmdOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/65 pt-24 backdrop-blur-xs"
          onClick={() => setCmdOpen(false)}
        >
          <div
            className="w-full max-w-lg overflow-hidden rounded-xl border border-white/15 bg-[#121620] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center border-b border-white/10 px-3.5 py-2.5">
              <Search className="mr-2 h-4 w-4 text-slate-400" />
              <input
                autoFocus
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                placeholder="노드 ID, 제목, 태그 검색... (Esc로 닫기)"
                className="flex-1 bg-transparent text-sm text-white outline-none"
              />
            </div>
            <div className="max-h-80 overflow-y-auto p-1.5">
              {cmdMatches.map((n) => (
                <button
                  key={n.id}
                  onClick={() => {
                    setSelectedId(n.id);
                    setActiveTab('notes');
                    setCmdOpen(false);
                  }}
                  className="flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-xs hover:bg-white/10"
                >
                  <span className="flex items-center gap-2">
                    <span className={`h-2 w-2 rounded-full ${TYPE_STYLES[n.type].dot}`} />
                    <span className="font-mono text-slate-400">{n.id}</span>
                    <span className="text-slate-100">{n.title}</span>
                  </span>
                  <ArrowRight className="h-3 w-3 text-slate-500" />
                </button>
              ))}
              {cmdMatches.length === 0 && (
                <div className="p-4 text-center text-xs text-slate-500">일치하는 노드가 없습니다.</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* AI Meeting Note Ingest (HITL Proposal) Modal */}
      {ingestOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
          onClick={() => setIngestOpen(false)}
        >
          <div
            className="w-full max-w-2xl rounded-xl border border-white/15 bg-[#121620] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-indigo-400" />
                <h3 className="text-sm font-semibold text-white">
                  Ingest Raw Note → Ontology Diff Proposal (HITL Approval)
                </h3>
              </div>
              <button onClick={() => setIngestOpen(false)} className="text-slate-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 space-y-2.5">
              <input
                value={ingestTitle}
                onChange={(e) => setIngestTitle(e.target.value)}
                placeholder="회의록 / 리서치 노트 제목"
                className="w-full rounded-md border border-white/10 bg-[#0B0D11] px-3 py-1.5 text-xs text-white outline-none"
              />
              <textarea
                value={ingestRaw}
                onChange={(e) => setIngestRaw(e.target.value)}
                rows={6}
                placeholder="결정:, 이슈:, 목표:, 반박: 형식이나 자유 회의록을 붙여넣으세요..."
                className="w-full rounded-md border border-white/10 bg-[#0B0D11] p-3 font-mono text-xs text-slate-200 outline-none"
              />
              <button
                onClick={handleRunIngestProposal}
                className="rounded-md bg-indigo-500/25 px-3 py-1.5 text-xs font-medium text-indigo-200 ring-1 ring-indigo-400/40 hover:bg-indigo-500/35"
              >
                Extract Signal / Decision / Issue / Outcome Proposal
              </button>
            </div>

            {proposal && (
              <div className="mt-4 rounded-lg border border-emerald-500/30 bg-emerald-500/[0.06] p-3.5 text-xs">
                <div className="font-semibold text-emerald-200">{proposal.rationale}</div>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <div>
                    <div className="text-[10px] font-semibold uppercase text-slate-400">Proposed Nodes</div>
                    {proposal.nodes.map((n) => (
                      <div key={n.tempId} className="mt-1 rounded bg-black/30 px-2 py-1 text-[11px]">
                        <span className="font-mono text-indigo-300">[{n.type}]</span> {n.title}
                      </div>
                    ))}
                  </div>
                  <div>
                    <div className="text-[10px] font-semibold uppercase text-slate-400">Proposed Edges</div>
                    {proposal.edges.map((e, i) => (
                      <div key={i} className="mt-1 rounded bg-black/30 px-2 py-1 font-mono text-[10px] text-slate-300">
                        {e.sourceRef} --[{e.relation}]--&gt; {e.targetRef}
                      </div>
                    ))}
                  </div>
                </div>
                <div className="mt-3 flex justify-end gap-2">
                  <button
                    onClick={() => setProposal(null)}
                    className="rounded border border-white/10 px-3 py-1 text-xs text-slate-300"
                  >
                    Discard
                  </button>
                  <button
                    onClick={handleCommitProposal}
                    className="rounded bg-emerald-500 px-3.5 py-1 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                  >
                    Approve & Commit to SQLite
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div className="fixed right-4 bottom-4 z-50 rounded-lg border border-indigo-400/30 bg-[#151A27] px-3.5 py-2 text-xs text-indigo-100 shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
};
