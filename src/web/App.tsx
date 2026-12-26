import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Command,
  Cpu,
  Database,
  Download,
  FileText,
  GitBranch,
  Home,
  Link2,
  Loader2,
  Moon,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Sun,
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
  WorkspaceRecord,
} from '../core/types.js';
import { EVAL_CASES, runBenchmarkSuite, type BenchmarkReport } from '../eval/benchmark.js';
import { OntologyGraph } from './OntologyGraph.js';
import { loadSavedSqliteBytes, saveSqliteBytes, triggerFileDownload } from './storage.js';

type ActiveTab = 'home' | 'notes' | 'tasks' | 'map' | 'ai';
type AIEngineChoice = 'offline' | 'ollama' | 'agy' | 'codex' | 'claude';

interface LocalProviderInfo {
  id: Exclude<AIEngineChoice, 'offline'>;
  label: string;
  available: boolean;
  detail: string;
  models?: string[];
}

interface LiveAIAskResult {
  engine: string;
  model: string;
  flatAnswer: string;
  flatLatencyMs: number;
  graphAnswer: string;
  graphLatencyMs: number;
}

const TYPE_INFO: Record<
  NodeType,
  {
    labelKo: string;
    shortKo: string;
    dot: string;
    pillLight: string;
    pillDark: string;
  }
> = {
  signal: {
    labelKo: '메모 · 근거',
    shortKo: '메모',
    dot: 'bg-sky-500',
    pillLight: 'bg-sky-50 text-sky-700 border-sky-200',
    pillDark: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
  decision: {
    labelKo: '의사결정',
    shortKo: '결정',
    dot: 'bg-amber-500',
    pillLight: 'bg-amber-50 text-amber-700 border-amber-200',
    pillDark: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  issue: {
    labelKo: '할 일',
    shortKo: '할 일',
    dot: 'bg-indigo-500',
    pillLight: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    pillDark: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  },
  entity: {
    labelKo: '대상 · 고객',
    shortKo: '대상',
    dot: 'bg-teal-500',
    pillLight: 'bg-teal-50 text-teal-700 border-teal-200',
    pillDark: 'bg-teal-500/15 text-teal-300 border-teal-500/30',
  },
  outcome: {
    labelKo: '목표 · 성과',
    shortKo: '목표',
    dot: 'bg-emerald-500',
    pillLight: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    pillDark: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
};

const PRESET_LABEL_KO: Record<WorkspacePresetId, { title: string; short: string }> = {
  'po-pm': { title: 'AI 제품 기획', short: 'PO · PM' },
  'kr-jp-bd': { title: '한·일 B2B 확장', short: 'BD · FDE' },
  'eng-ax': { title: 'AI · 데이터 플랫폼', short: '개발 · AX' },
  blank: { title: '나만의 공간', short: '개인용' },
};

const STATUS_KO: Record<string, string> = {
  active: '활성',
  proposed: '검토 중',
  accepted: '확정됨',
  contested: '재검토 필요',
  deprecated: '보류',
  backlog: '대기',
  todo: '할 일',
  in_progress: '진행 중',
  blocked: '막힘',
  done: '완료',
  at_risk: '주의 필요',
  achieved: '달성',
};

const PRIORITY_KO: Record<Priority, string> = {
  urgent: '긴급',
  high: '높음',
  medium: '보통',
  low: '낮음',
};

const RELATION_KO: Record<RelationType, string> = {
  supports: '근거가 됨',
  contradicts: '반박함',
  spawns: '할 일 생성',
  blocks: '진행을 막음',
  depends_on: '의존함',
  targets: '목표로 삼음',
};

const ISSUE_COLUMNS = ['backlog', 'todo', 'in_progress', 'blocked', 'done'] as const;
const RELATIONS: RelationType[] = ['supports', 'contradicts', 'spawns', 'blocks', 'depends_on', 'targets'];
const PRIORITIES: Priority[] = ['urgent', 'high', 'medium', 'low'];

const SAMPLE_MEETING_NOTES: Record<WorkspacePresetId, { title: string; body: string }> = {
  'po-pm': {
    title: '엔터프라이즈 고객 자문단 미팅 메모',
    body: [
      '참석: B2B 고객사 PM 4명, 제품팀',
      '결정: AI 요약 옆 출처를 누르면 원문 문장으로 바로 이동하는 기능을 1분기 필수 스펙으로 확정',
      '이슈: 출처 클릭 시 원문 하이라이트 점프 UI 구현 (긴급)',
      '목표: AI 요약 신뢰도 만족도 85% 이상 달성',
      '참고: 기존 DEC-02 결정과 ISS-02 작업에 바로 이어짐',
    ].join('\n'),
  },
  'kr-jp-bd': {
    title: '도쿄 파트너 B사 2차 공동 제안 미팅',
    body: [
      '참석: 파트너 B사 영업이사, SE 2명',
      '결정: 일본 금융권 고객용 온프레미스 컨테이너 배포 옵션을 표준 제안서에 추가',
      '이슈: 도쿄 리전 배포 가이드 및 일본어 보안 체크리스트 정리 (긴급)',
      '목표: 2분기 내 파트너 경유 신규 파일럿 2건 수주',
      '참고: 기존 DEC-01 도쿄 리전 격리 및 ENT-02 파트너 채널과 연계',
    ].join('\n'),
  },
  'eng-ax': {
    title: '주간 AI 플랫폼 성능 회고 미팅',
    body: [
      '참석: AI플랫폼팀, 보안팀, 인프라팀',
      '결정: 검색 응답 타임아웃 2.5초 예산제 및 캐시 폴백 레이어 도입',
      '이슈: 하이브리드 검색 타임아웃 폴백 미들웨어와 Grafana 알림 추가 (긴급)',
      '목표: 전사 RAG 서비스 가용성 99.9% 유지',
      '참고: 기존 SIG-01 장애 리포트 및 DEC-01 결정과 연결',
    ].join('\n'),
  },
  blank: {
    title: '새 프로젝트 아이디어 메모',
    body: [
      '결정: 가장 중요한 문제 1개만 먼저 풀어 2주 안에 첫 버전 공개',
      '이슈: 핵심 화면과 저장 기능 구현 (긴급)',
      '목표: 첫 주 실사용자 피드백 10건 모으기',
    ].join('\n'),
  },
};

export const App: React.FC = () => {
  const dbRef = useRef<KernoDB | null>(null);
  const [ready, setReady] = useState(false);
  const [sqliteVersion, setSqliteVersion] = useState('');
  const [isDark, setIsDark] = useState(false);
  const [workspaceId, setWorkspaceId] = useState<string>('default');
  const [activeTab, setActiveTab] = useState<ActiveTab>('home');
  const [tick, setTick] = useState(0);

  // Workspace switcher & creation modal
  const wsMenuRef = useRef<HTMLDivElement | null>(null);
  const [wsMenuOpen, setWsMenuOpen] = useState(false);
  const [newWsOpen, setNewWsOpen] = useState(false);
  const [newWsName, setNewWsName] = useState('');
  const [newWsTemplate, setNewWsTemplate] = useState<WorkspacePresetId>('blank');

  // Selection & View Controls
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [noteTypeFilter, setNoteTypeFilter] = useState<NodeType | 'all'>('all');
  const [taskViewMode, setTaskViewMode] = useState<'board' | 'list'>('board');
  const [impactReport, setImpactReport] = useState<ImpactReport | null>(null);
  const [showTechDetails, setShowTechDetails] = useState(false);
  const [showBenchDetails, setShowBenchDetails] = useState(false);

  // Local AI Bridge State (Ollama / agy / codex / claude)
  const [bridgeAvailable, setBridgeAvailable] = useState(false);
  const [localProviders, setLocalProviders] = useState<LocalProviderInfo[]>([]);
  const [aiEngine, setAiEngine] = useState<AIEngineChoice>('offline');
  const [ollamaModel, setOllamaModel] = useState('qwen2.5:7b');

  // AI Ask & Eval State
  const [askQuery, setAskQuery] = useState('');
  const [comparison, setComparison] = useState<ComparisonResult | null>(null);
  const [liveAsk, setLiveAsk] = useState<LiveAIAskResult | null>(null);
  const [askLoading, setAskLoading] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const [benchmark, setBenchmark] = useState<BenchmarkReport | null>(null);

  // Modals
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState('');
  const [ingestOpen, setIngestOpen] = useState(false);
  const [ingestTitle, setIngestTitle] = useState('');
  const [ingestRaw, setIngestRaw] = useState('');
  const [ingestLoading, setIngestLoading] = useState(false);
  const [ingestError, setIngestError] = useState<string | null>(null);
  const [proposal, setProposal] = useState<ExtractionProposal | null>(null);

  // Edge Linker Form
  const [newEdgeTarget, setNewEdgeTarget] = useState('');
  const [newEdgeRel, setNewEdgeRel] = useState<RelationType>('supports');

  // Toast
  const [toast, setToast] = useState<string | null>(null);
  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 2800);
  }, []);

  const persistAndRefresh = useCallback(async () => {
    const db = dbRef.current;
    if (!db) return;
    setTick((t) => t + 1);
    await saveSqliteBytes(db.exportBytes());
  }, []);

  // Initialize SQLite 3.55 WASM + IndexedDB
  useEffect(() => {
    let mounted = true;
    (async () => {
      const saved = await loadSavedSqliteBytes();
      const db = await KernoDB.open(saved);
      let wsList = db.listWorkspaceRecords();
      if (wsList.length === 0) {
        // 1 interactive starter sample (for instant showcase) + 1 blank personal workspace (ready for real use)
        seedWorkspace(db, 'starter-sample', 'po-pm', '시작 샘플 (AI 제품 기획)');
        seedWorkspace(db, 'my-personal', 'blank', '내 워크스페이스');
        await saveSqliteBytes(db.exportBytes());
        wsList = db.listWorkspaceRecords();
      }
      if (!mounted) {
        db.close();
        return;
      }
      dbRef.current = db;
      setSqliteVersion(db.sqliteVersion);
      const firstWs = wsList[0].id;
      setWorkspaceId(firstWs);
      setReady(true);
      const initialNodes = db.listNodes(firstWs);
      setSelectedId(initialNodes.find((n) => n.type === 'decision')?.id ?? initialNodes[0]?.id ?? null);
    })();
    return () => {
      mounted = false;
    };
  }, []);

  // Detect Local AI Bridge (Ollama / agy / codex / claude)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/ai/status');
        if (!res.ok) return;
        const data = (await res.json()) as { bridge?: boolean; providers?: LocalProviderInfo[] };
        if (cancelled || !data.bridge) return;
        setBridgeAvailable(true);
        const list = data.providers || [];
        setLocalProviders(list);
        const ollama = list.find((p) => p.id === 'ollama');
        if (ollama?.models && ollama.models.length > 0) {
          setOllamaModel(ollama.models[0]);
        }
      } catch {
        // Static deployment without local AI bridge: stay cleanly in offline mode
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Close workspace dropdown on any click outside (backdrop-blur traps position:fixed inside header)
  useEffect(() => {
    if (!wsMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wsMenuRef.current && !wsMenuRef.current.contains(e.target as Node)) {
        setWsMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [wsMenuOpen]);

  // Keyboard shortcuts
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
        setWsMenuOpen(false);
        setNewWsOpen(false);
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === '1') setActiveTab('home');
      if (e.key === '2') setActiveTab('notes');
      if (e.key === '3') setActiveTab('tasks');
      if (e.key === '4') setActiveTab('map');
      if (e.key === '5') setActiveTab('ai');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const { workspaces, nodes, edges, diagnostics, events } = useMemo(() => {
    const db = dbRef.current;
    if (!db || !ready) {
      return {
        workspaces: [] as WorkspaceRecord[],
        nodes: [] as OntologyNode[],
        edges: [] as OntologyEdge[],
        diagnostics: null as DiagnosticsReport | null,
        events: [] as AuditEvent[],
      };
    }
    return {
      workspaces: db.listWorkspaceRecords(),
      nodes: db.listNodes(workspaceId),
      edges: db.listEdges(workspaceId),
      diagnostics: db.runDiagnostics(workspaceId),
      events: db.listEvents(workspaceId, 30),
    };
  }, [ready, workspaceId, tick]);

  const currentWorkspace = useMemo(
    () => workspaces.find((w) => w.id === workspaceId) ?? workspaces[0] ?? null,
    [workspaces, workspaceId],
  );
  const currentTemplateId: WorkspacePresetId = currentWorkspace?.templateId ?? 'blank';

  const nodesMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const selectedNode = selectedId ? nodesMap.get(selectedId) ?? null : null;

  const diagnosticNodeIds = useMemo(() => {
    const s = new Set<string>();
    diagnostics?.items.forEach((d) => d.nodeIds.forEach((id) => s.add(id)));
    return s;
  }, [diagnostics]);

  const handleSwitchWorkspace = (nextId: string) => {
    setWorkspaceId(nextId);
    setWsMenuOpen(false);
    setImpactReport(null);
    setComparison(null);
    setLiveAsk(null);
    setAskError(null);
    const db = dbRef.current;
    if (db) {
      const wsNodes = db.listNodes(nextId);
      setSelectedId(wsNodes.find((n) => n.type === 'decision')?.id ?? wsNodes[0]?.id ?? null);
      const wsMeta = db.listWorkspaceRecords().find((w) => w.id === nextId);
      const sample = EVAL_CASES.find((c) => c.workspaceId === wsMeta?.templateId);
      setAskQuery(sample?.query ?? '');
    }
  };

  const handleCreateWorkspace = async () => {
    const db = dbRef.current;
    if (!db) return;
    const label =
      newWsName.trim() ||
      (newWsTemplate === 'blank' ? `새 공간 ${workspaces.length + 1}` : PRESET_LABEL_KO[newWsTemplate].title);
    const id = `ws-${Date.now().toString(36)}`;
    seedWorkspace(db, id, newWsTemplate, label);
    setNewWsOpen(false);
    setNewWsName('');
    setNewWsTemplate('blank');
    await persistAndRefresh();
    handleSwitchWorkspace(id);
    showToast(`'${label}' 워크스페이스를 만들었어요`);
  };

  const handleDeleteWorkspace = async (targetId: string) => {
    const db = dbRef.current;
    if (!db || workspaces.length <= 1) return;
    db.deleteWorkspace(targetId);
    const remaining = db.listWorkspaceRecords();
    await persistAndRefresh();
    if (workspaceId === targetId && remaining[0]) {
      handleSwitchWorkspace(remaining[0].id);
    }
    showToast('워크스페이스를 삭제했어요');
  };

  const runIsolatedBenchmark = useCallback(async () => {
    const benchDb = await KernoDB.open();
    seedAllPresets(benchDb);
    const report = runBenchmarkSuite(benchDb);
    benchDb.close();
    setBenchmark(report);
  }, []);

  useEffect(() => {
    const db = dbRef.current;
    if (!db || !ready || activeTab !== 'ai') return;
    if (!benchmark) {
      void runIsolatedBenchmark();
    }
    if (!askQuery && currentTemplateId !== 'blank') {
      const sample = EVAL_CASES.find((c) => c.workspaceId === currentTemplateId) ?? EVAL_CASES[0];
      setAskQuery(sample.query);
      setComparison(db.compareRetrieval(workspaceId, sample.query, 4));
    }
  }, [activeTab, ready, workspaceId, askQuery, currentTemplateId, benchmark, runIsolatedBenchmark]);

  // Mutations
  const handleCreateNode = async (
    type: NodeType,
    linkFrom?: { sourceId: string; relation: RelationType },
  ) => {
    const db = dbRef.current;
    if (!db) return;
    const node = db.upsertNode({
      workspaceId,
      type,
      title: `새 ${TYPE_INFO[type].shortKo}`,
      body: linkFrom ? `이어진 항목: [[${linkFrom.sourceId}]]\n\n내용을 편하게 적어보세요.` : '',
      reason: `UI에서 새 ${TYPE_INFO[type].shortKo} 작성`,
      syncWikiLinks: false,
    });
    if (linkFrom) {
      db.addEdge({
        workspaceId,
        sourceId: linkFrom.sourceId,
        targetId: node.id,
        relation: linkFrom.relation,
        note: `${linkFrom.sourceId}에서 이어짐`,
      });
    }
    setSelectedId(node.id);
    setActiveTab('notes');
    await persistAndRefresh();
    showToast(`새 ${TYPE_INFO[type].shortKo}(${node.id})를 만들었어요`);
  };

  const handleUpdateNode = async (
    id: string,
    patch: Partial<Pick<OntologyNode, 'title' | 'body' | 'status' | 'priority' | 'confidence' | 'tags'>>,
    reason = '내용 수정',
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
    db.deleteNode(workspaceId, id, 'user', '사용자 삭제');
    if (selectedId === id) setSelectedId(null);
    if (impactReport?.root.id === id) setImpactReport(null);
    await persistAndRefresh();
    showToast(`${id} 항목을 삭제했어요`);
  };

  const handleAddEdge = async () => {
    const db = dbRef.current;
    if (!db || !selectedNode || !newEdgeTarget || newEdgeTarget === selectedNode.id) return;
    db.addEdge({
      workspaceId,
      sourceId: selectedNode.id,
      targetId: newEdgeTarget,
      relation: newEdgeRel,
      note: '편집기에서 직접 연결',
    });
    setNewEdgeTarget('');
    await persistAndRefresh();
    showToast(`${selectedNode.id}와 ${newEdgeTarget}를 연결했어요`);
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
    setActiveTab('map');
  };

  const handleResetPreset = async () => {
    const db = dbRef.current;
    if (!db) return;
    seedWorkspace(db, workspaceId, currentTemplateId, currentWorkspace?.name || '내 워크스페이스');
    setImpactReport(null);
    setComparison(null);
    setLiveAsk(null);
    const wsNodes = db.listNodes(workspaceId);
    setSelectedId(wsNodes.find((n) => n.type === 'decision')?.id ?? wsNodes[0]?.id ?? null);
    await persistAndRefresh();
    showToast(`'${currentWorkspace?.name || '워크스페이스'}'를 초기화했어요`);
  };

  const handleExportMarkdown = () => {
    const db = dbRef.current;
    if (!db) return;
    const files = db.exportObsidianVault(workspaceId);
    const bundled = files
      .map((f) => `<!-- FILE: ${f.filename} -->\n${f.content}`)
      .join('\n\n---\n\n');
    triggerFileDownload(`kotohub-${workspaceId}-obsidian.md`, bundled, 'text/markdown;charset=utf-8');
    showToast(`옵시디언 마크다운 ${files.length}개를 저장했어요`);
  };

  const handleExportSqlite = () => {
    const db = dbRef.current;
    if (!db) return;
    triggerFileDownload(
      `kotohub-${workspaceId}.sqlite`,
      db.exportBytes() as unknown as BlobPart,
      'application/x-sqlite3',
    );
    showToast('SQLite 데이터베이스 백업을 저장했어요');
  };

  const handleImportSqliteFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const restored = await KernoDB.open(buf);
      const wsRecords = restored.listWorkspaceRecords();
      if (wsRecords.length === 0) {
        const ids = restored.listWorkspaces();
        if (ids.length === 0) {
          seedWorkspace(restored, 'my-personal', 'blank', '내 워크스페이스');
        } else {
          ids.forEach((id) => restored.upsertWorkspaceRecord(id, id, 'blank'));
        }
      }
      dbRef.current?.close();
      dbRef.current = restored;
      const nextWs = restored.listWorkspaceRecords()[0]?.id || 'my-personal';
      setWorkspaceId(nextWs);
      setImpactReport(null);
      setComparison(null);
      const wsNodes = restored.listNodes(nextWs);
      setSelectedId(wsNodes[0]?.id ?? null);
      await persistAndRefresh();
      showToast(`SQLite 백업(${file.name})을 복원했어요`);
    } catch (err) {
      showToast(`SQLite 복원 실패: ${err instanceof Error ? err.message : String(err)}`);
    }
    e.target.value = '';
  };

  const handleImportMarkdownFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const db = dbRef.current;
    const file = e.target.files?.[0];
    if (!db || !file) return;
    const text = await file.text();
    const res = db.importObsidianVault(workspaceId, [{ filename: file.name, content: text }]);
    await persistAndRefresh();
    showToast(`노트 ${res.nodesImported}개와 연결 ${res.edgesSynced}개를 가져왔어요`);
    e.target.value = '';
  };

  // AI Ask (Offline SQLite comparison + Optional Real Local LLM via Ollama/agy/codex/claude)
  const handleRunAsk = async (q?: string) => {
    const db = dbRef.current;
    const targetQ = (q ?? askQuery).trim();
    if (!db || !targetQ) return;
    setAskQuery(targetQ);
    setAskError(null);
    setLiveAsk(null);

    const cmp = db.compareRetrieval(workspaceId, targetQ, 4);
    setComparison(cmp);

    if (aiEngine !== 'offline' && bridgeAvailable) {
      setAskLoading(true);
      try {
        const res = await fetch('/api/ai/ask', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            engine: aiEngine,
            model: aiEngine === 'ollama' ? ollamaModel : undefined,
            query: targetQ,
            flatContext: cmp.flat.contextPreview,
            graphContext: cmp.graph.contextPreview,
          }),
        });
        const data = (await res.json()) as LiveAIAskResult & { error?: string };
        if (!res.ok) throw new Error(data.error || '로컬 AI 응답 실패');
        setLiveAsk(data);
      } catch (err) {
        setAskError(err instanceof Error ? err.message : String(err));
      } finally {
        setAskLoading(false);
      }
    }
  };

  // AI Note Ingest (Offline instant or Real Local LLM via Ollama/agy/codex/claude)
  const handleRunIngestProposal = async () => {
    const db = dbRef.current;
    if (!db || !ingestRaw.trim()) return;
    setIngestError(null);

    if (aiEngine !== 'offline' && bridgeAvailable) {
      setIngestLoading(true);
      try {
        const res = await fetch('/api/ai/extract', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            engine: aiEngine,
            model: aiEngine === 'ollama' ? ollamaModel : undefined,
            title: ingestTitle || '회의록 메모',
            rawText: ingestRaw,
            existingNodes: nodes.map((n) => ({ id: n.id, type: n.type, title: n.title })),
          }),
        });
        const data = (await res.json()) as ExtractionProposal & { error?: string };
        if (!res.ok) throw new Error(data.error || 'AI 정리 실패');
        setProposal(data);
        return;
      } catch (err) {
        setIngestError(
          `${aiEngine} 호출 중 오류가 발생해 오프라인 자동 정리로 대신 추출했어요: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      } finally {
        setIngestLoading(false);
      }
    }

    setProposal(db.proposeFromRawNote(workspaceId, ingestTitle || '회의록 메모', ingestRaw));
  };

  const handleCommitProposal = async () => {
    const db = dbRef.current;
    if (!db || !proposal) return;
    const res = db.commitProposal(workspaceId, proposal, 'user', '사용자 승인으로 회의록 반영');
    setProposal(null);
    setIngestOpen(false);
    setIngestTitle('');
    setIngestRaw('');
    if (res.createdNodes[0]) setSelectedId(res.createdNodes[0].id);
    setActiveTab('map');
    await persistAndRefresh();
    showToast(`항목 ${res.createdNodes.length}개와 연결 ${res.createdEdges.length}개를 반영했어요`);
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
      <div className="flex h-screen items-center justify-center bg-[#F8F7F4] text-sm text-stone-500">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-indigo-500" />
        KotoHub 워크스페이스를 준비하고 있어요...
      </div>
    );
  }

  // Theme tokens
  const surfaceCanvas = isDark ? 'bg-[#111318] text-slate-100' : 'bg-[#F8F7F4] text-[#1F1D1A]';
  const surfaceSidebar = isDark ? 'bg-[#151821] border-white/10' : 'bg-[#F2F0EB] border-[#E6E2D8]';
  const surfaceHeader = isDark ? 'bg-[#151821]/95 border-white/10' : 'bg-white/90 border-[#E6E2D8]';
  const surfaceCard = isDark
    ? 'bg-[#1A1E29] border-white/10'
    : 'bg-white border-[#E7E4DC] shadow-[0_1px_2px_rgba(28,25,23,0.04)]';
  const textMuted = isDark ? 'text-slate-400' : 'text-[#6B665E]';
  const inputBg = isDark
    ? 'bg-[#111318] border-white/10 text-slate-100 placeholder:text-slate-500'
    : 'bg-[#FAF9F6] border-[#E4E0D7] text-[#1F1D1A] placeholder:text-stone-400';

  const currentPreset = WORKSPACE_PRESETS.find((p) => p.id === currentTemplateId) ?? WORKSPACE_PRESETS[3];
  const issueNodes = nodes.filter((n) => n.type === 'issue');
  const activeIssues = issueNodes.filter((n) => n.status !== 'done');
  const filteredNotes = noteTypeFilter === 'all' ? nodes : nodes.filter((n) => n.type === noteTypeFilter);
  const incomingEdges = selectedNode ? edges.filter((e) => e.targetId === selectedNode.id) : [];
  const outgoingEdges = selectedNode ? edges.filter((e) => e.sourceId === selectedNode.id) : [];
  const ollamaInfo = localProviders.find((p) => p.id === 'ollama');

  return (
    <div className={`${isDark ? 'dark' : ''} flex h-screen flex-col overflow-hidden break-keep transition-colors ${surfaceCanvas}`}>
      {/* Clean Top Bar */}
      <header className={`relative z-30 flex h-14 shrink-0 items-center justify-between border-b px-4 backdrop-blur ${surfaceHeader}`}>
        <div className="flex items-center gap-3">
          {/* Haru Brand Mark */}
          <button
            onClick={() => setActiveTab('home')}
            className="flex items-center gap-2.5 text-left"
          >
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-orange-400 via-pink-500 to-indigo-500 shadow-xs">
              <div className="h-3 w-3 rounded-full bg-white/95" />
            </div>
            <div>
              <div className="flex items-baseline gap-1.5">
                <span className="text-[15px] font-bold tracking-tight">KotoHub</span>
                <span className={`text-[11px] font-medium ${textMuted}`}>言事</span>
              </div>
            </div>
          </button>

          <div className={`mx-1 h-5 w-px ${isDark ? 'bg-white/10' : 'bg-[#E4E0D7]'}`} />

          {/* Notion/Linear-style Dynamic Workspace Dropdown */}
          <div ref={wsMenuRef} className="relative">
            <button
              onClick={() => setWsMenuOpen((v) => !v)}
              className={`flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                isDark
                  ? 'border-white/10 bg-white/[0.04] text-slate-100 hover:bg-white/[0.08]'
                  : 'border-[#E4E0D7] bg-[#F7F6F2] text-[#1F1D1A] hover:bg-[#EFECE4]'
              }`}
            >
              <span className="max-w-[160px] truncate">{currentWorkspace?.name || '내 워크스페이스'}</span>
              <ChevronDown className="h-3.5 w-3.5 opacity-60" />
            </button>

            {wsMenuOpen && (
              <div
                className={`absolute left-0 z-50 mt-1.5 w-64 rounded-2xl border p-1.5 shadow-xl ${surfaceCard}`}
              >
                <div className={`px-2.5 py-1.5 text-[10px] font-semibold ${textMuted}`}>내 워크스페이스</div>
                <div className="space-y-0.5">
                  {workspaces.map((w) => {
                    const active = w.id === workspaceId;
                    return (
                      <div
                        key={w.id}
                        className={`flex items-center justify-between rounded-xl px-2.5 py-1.5 text-xs ${
                          active
                            ? isDark
                              ? 'bg-indigo-500/20 font-semibold text-indigo-200'
                              : 'bg-indigo-50 font-semibold text-indigo-700'
                            : 'hover:bg-black/5 dark:hover:bg-white/5'
                        }`}
                      >
                        <button
                          onClick={() => handleSwitchWorkspace(w.id)}
                          className="flex-1 truncate text-left"
                        >
                          {w.name}
                        </button>
                        {workspaces.length > 1 && (
                          <button
                            onClick={() => handleDeleteWorkspace(w.id)}
                            className="ml-2 rounded p-0.5 text-stone-400 hover:text-rose-500"
                            title="워크스페이스 삭제"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
                <div className="mt-1.5 border-t border-black/10 pt-1.5 dark:border-white/10">
                  <button
                    onClick={() => {
                      setWsMenuOpen(false);
                      setNewWsName('');
                      setNewWsTemplate('blank');
                      setNewWsOpen(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-xs font-semibold text-indigo-600 hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-indigo-500/15"
                  >
                    <Plus className="h-3.5 w-3.5" /> 새 워크스페이스 추가
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Utility Controls */}
        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              const sample = SAMPLE_MEETING_NOTES[currentTemplateId];
              setIngestTitle(sample.title);
              setIngestRaw(sample.body);
              setProposal(null);
              setIngestError(null);
              setIngestOpen(true);
            }}
            className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-500"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>AI 회의록 정리</span>
          </button>

          <button
            onClick={() => {
              setCmdOpen(true);
              setCmdQuery('');
            }}
            className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs transition ${
              isDark
                ? 'border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.08]'
                : 'border-[#E4E0D7] bg-[#FAF9F6] text-stone-600 hover:bg-[#F2F0EB]'
            }`}
          >
            <Command className="h-3 w-3" />
            <span className="hidden sm:inline">빠른 검색</span>
          </button>

          <button
            onClick={() => setIsDark((d) => !d)}
            className={`rounded-xl border p-2 transition ${
              isDark
                ? 'border-white/10 text-amber-300 hover:bg-white/5'
                : 'border-[#E4E0D7] text-stone-600 hover:bg-[#F2F0EB]'
            }`}
            title={isDark ? '라이트 모드로 전환' : '다크 모드로 전환'}
          >
            {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>
        </div>
      </header>

      {/* Body Layout */}
      <div className="flex min-h-0 flex-1">
        {/* Soft Left Sidebar */}
        <aside className={`flex w-56 shrink-0 flex-col justify-between border-r p-3 ${surfaceSidebar}`}>
          <div className="space-y-5">
            {/* Primary Navigation */}
            <nav className="space-y-1">
              {[
                { id: 'home' as const, label: '홈', icon: Home, count: null },
                { id: 'notes' as const, label: '메모', icon: FileText, count: nodes.length },
                { id: 'tasks' as const, label: '할 일', icon: CheckCircle2, count: activeIssues.length },
                { id: 'map' as const, label: '연결 지도', icon: GitBranch, count: diagnostics?.items.length ?? 0 },
                { id: 'ai' as const, label: 'AI 비서', icon: Sparkles, count: null },
              ].map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => setActiveTab(item.id)}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-[13px] font-medium transition ${
                      active
                        ? isDark
                          ? 'bg-white/10 text-white'
                          : 'bg-white text-[#1F1D1A] shadow-xs'
                        : `${textMuted} hover:bg-black/[0.04] dark:hover:bg-white/[0.04]`
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className={`h-4 w-4 ${active ? 'text-indigo-500' : ''}`} />
                      {item.label}
                    </span>
                    {item.count !== null && item.count > 0 && (
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                          item.id === 'map' && (diagnostics?.items.length ?? 0) > 0
                            ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                            : isDark
                              ? 'bg-white/10 text-slate-300'
                              : 'bg-stone-200/70 text-stone-600'
                        }`}
                      >
                        {item.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            {/* Quick Add Section */}
            <div>
              <div className={`mb-2 px-2 text-[11px] font-semibold ${textMuted}`}>빠르게 만들기</div>
              <div className="space-y-0.5">
                {(['signal', 'decision', 'issue', 'outcome'] as NodeType[]).map((t) => (
                  <button
                    key={t}
                    onClick={() => handleCreateNode(t)}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition ${
                      isDark ? 'text-slate-300 hover:bg-white/5' : 'text-stone-700 hover:bg-white/70'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span className={`h-2 w-2 rounded-full ${TYPE_INFO[t].dot}`} />
                      새 {TYPE_INFO[t].shortKo}
                    </span>
                    <Plus className="h-3.5 w-3.5 opacity-50" />
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Bottom Backup / Vault Actions */}
          <div className="space-y-2">
            <div
              className={`rounded-xl border p-2.5 text-[11px] ${
                isDark ? 'border-white/10 bg-white/[0.02]' : 'border-[#E6E2D8] bg-white/70'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className={textMuted}>로컬 AI 브리지</span>
                <span className="flex items-center gap-1 font-medium">
                  <span
                    className={`h-2 w-2 rounded-full ${bridgeAvailable ? 'bg-emerald-500' : 'bg-stone-400'}`}
                  />
                  {bridgeAvailable ? '연결됨' : '웹 데모'}
                </span>
              </div>
              <div className="mt-2 flex items-center gap-1">
                <button
                  onClick={handleExportMarkdown}
                  className={`flex flex-1 items-center justify-center gap-1 rounded-lg border py-1 text-[11px] transition ${
                    isDark ? 'border-white/10 hover:bg-white/5' : 'border-[#E4E0D7] hover:bg-stone-100'
                  }`}
                  title="옵시디언 .md로 백업"
                >
                  <Download className="h-3 w-3" /> .md
                </button>
                <label
                  className={`flex flex-1 cursor-pointer items-center justify-center gap-1 rounded-lg border py-1 text-[11px] transition ${
                    isDark ? 'border-white/10 hover:bg-white/5' : 'border-[#E4E0D7] hover:bg-stone-100'
                  }`}
                  title="옵시디언 .md 가져오기"
                >
                  <Upload className="h-3 w-3" /> 열기
                  <input type="file" accept=".md,.txt" className="hidden" onChange={handleImportMarkdownFile} />
                </label>
                <button
                  onClick={handleExportSqlite}
                  className={`rounded-lg border p-1 transition ${
                    isDark ? 'border-white/10 hover:bg-white/5' : 'border-[#E4E0D7] hover:bg-stone-100'
                  }`}
                  title="SQLite DB 백업 저장 (.sqlite)"
                >
                  <Database className="h-3 w-3" />
                </button>
                <label
                  className={`cursor-pointer rounded-lg border px-1.5 py-1 text-[10px] font-medium transition ${
                    isDark ? 'border-white/10 hover:bg-white/5' : 'border-[#E4E0D7] hover:bg-stone-100'
                  }`}
                  title="SQLite DB 백업 불러오기 (.sqlite)"
                >
                  복원
                  <input type="file" accept=".sqlite,.db" className="hidden" onChange={handleImportSqliteFile} />
                </label>
                <button
                  onClick={handleResetPreset}
                  className={`rounded-lg border p-1 transition ${
                    isDark ? 'border-white/10 hover:bg-white/5' : 'border-[#E4E0D7] hover:bg-stone-100'
                  }`}
                  title="샘플 초기화"
                >
                  <RotateCcw className="h-3 w-3" />
                </button>
              </div>
            </div>
          </div>
        </aside>

        {/* Main Content */}
        <main className="flex min-w-0 flex-1 overflow-hidden">
          {/* TAB 1: HOME (WARM OVERVIEW) */}
          {activeTab === 'home' && (
            <div className="flex-1 overflow-y-auto px-6 py-7">
              <div className="mx-auto max-w-5xl space-y-6">
                {/* Greeting Banner */}
                <div className="flex flex-wrap items-end justify-between gap-4">
                  <div>
                    <div className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/10 px-3 py-1 text-xs font-medium text-indigo-600 dark:text-indigo-300">
                      <span>{currentWorkspace?.name || '내 워크스페이스'}</span>
                    </div>
                    <h1 className="mt-2.5 text-2xl font-bold tracking-tight">
                      오늘의 생각과 일을 한 흐름으로 정리해 보세요
                    </h1>
                    <p className={`mt-1 text-sm ${textMuted}`}>{currentPreset.subtitle}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => handleCreateNode('signal')}
                      className={`flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
                        isDark
                          ? 'border-white/10 bg-white/5 hover:bg-white/10'
                          : 'border-[#E4E0D7] bg-white hover:bg-stone-50'
                      }`}
                    >
                      <Plus className="h-3.5 w-3.5" /> 새 메모 쓰기
                    </button>
                    <button
                      onClick={() => setActiveTab('map')}
                      className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
                    >
                      <GitBranch className="h-3.5 w-3.5" /> 연결 지도 보기
                    </button>
                  </div>
                </div>

                {/* 4 Clean Summary Cards */}
                <div className="grid grid-cols-2 gap-3.5 md:grid-cols-4">
                  {[
                    {
                      label: '메모 · 근거',
                      value: nodes.filter((n) => n.type === 'signal').length,
                      unit: '개',
                      dot: 'bg-sky-500',
                      onClick: () => {
                        setNoteTypeFilter('signal');
                        setActiveTab('notes');
                      },
                    },
                    {
                      label: '의사결정',
                      value: nodes.filter((n) => n.type === 'decision').length,
                      unit: '건',
                      dot: 'bg-amber-500',
                      onClick: () => {
                        setNoteTypeFilter('decision');
                        setActiveTab('notes');
                      },
                    },
                    {
                      label: '진행 중 할 일',
                      value: activeIssues.length,
                      unit: '건',
                      dot: 'bg-indigo-500',
                      onClick: () => setActiveTab('tasks'),
                    },
                    {
                      label: '워크스페이스 건강도',
                      value: diagnostics?.healthScore ?? 100,
                      unit: '점',
                      dot: (diagnostics?.healthScore ?? 100) >= 75 ? 'bg-emerald-500' : 'bg-rose-500',
                      onClick: () => setActiveTab('map'),
                    },
                  ].map((stat) => (
                    <button
                      key={stat.label}
                      onClick={stat.onClick}
                      className={`rounded-2xl border p-4 text-left transition hover:-translate-y-0.5 ${surfaceCard}`}
                    >
                      <div className="flex items-center gap-2 text-xs font-medium">
                        <span className={`h-2 w-2 rounded-full ${stat.dot}`} />
                        <span className={textMuted}>{stat.label}</span>
                      </div>
                      <div className="mt-2 flex items-baseline gap-1">
                        <span className="text-2xl font-bold">{stat.value}</span>
                        <span className={`text-xs ${textMuted}`}>{stat.unit}</span>
                      </div>
                    </button>
                  ))}
                </div>

                {/* 3-Step Friendly Walkthrough */}
                <div className={`rounded-2xl border p-4 ${surfaceCard}`}>
                  <div className="text-xs font-semibold">처음 오셨나요? 3단계로 바로 체험해 보세요</div>
                  <div className="mt-3 grid gap-2.5 md:grid-cols-3">
                    <button
                      onClick={() => {
                        const sample = SAMPLE_MEETING_NOTES[currentTemplateId];
                        setIngestTitle(sample.title);
                        setIngestRaw(sample.body);
                        setProposal(null);
                        setIngestOpen(true);
                      }}
                      className={`flex items-start gap-3 rounded-xl border p-3 text-left transition ${
                        isDark ? 'border-white/10 hover:bg-white/5' : 'border-[#ECE9E2] bg-[#FAF9F6] hover:bg-[#F2F0EB]'
                      }`}
                    >
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-500/15 text-xs font-bold text-indigo-600 dark:text-indigo-300">
                        1
                      </span>
                      <div>
                        <div className="text-xs font-semibold">AI 회의록 정리</div>
                        <div className={`mt-0.5 text-[11px] ${textMuted}`}>
                          메모를 넣으면 결정·할 일·목표로 자동 분류해 드려요
                        </div>
                      </div>
                    </button>

                    <button
                      onClick={() => {
                        const dec = nodes.find((n) => n.type === 'decision');
                        if (dec) handleSimulateImpact(dec.id);
                        else setActiveTab('map');
                      }}
                      className={`flex items-start gap-3 rounded-xl border p-3 text-left transition ${
                        isDark ? 'border-white/10 hover:bg-white/5' : 'border-[#ECE9E2] bg-[#FAF9F6] hover:bg-[#F2F0EB]'
                      }`}
                    >
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-xs font-bold text-amber-600 dark:text-amber-300">
                        2
                      </span>
                      <div>
                        <div className="text-xs font-semibold">“이게 바뀌면?” 영향 보기</div>
                        <div className={`mt-0.5 text-[11px] ${textMuted}`}>
                          결정 하나가 바뀔 때 영향받는 할 일과 목표를 확인해요
                        </div>
                      </div>
                    </button>

                    <button
                      onClick={() => setActiveTab('ai')}
                      className={`flex items-start gap-3 rounded-xl border p-3 text-left transition ${
                        isDark ? 'border-white/10 hover:bg-white/5' : 'border-[#ECE9E2] bg-[#FAF9F6] hover:bg-[#F2F0EB]'
                      }`}
                    >
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-xs font-bold text-emerald-600 dark:text-emerald-300">
                        3
                      </span>
                      <div>
                        <div className="text-xs font-semibold">AI 비서에게 묻기</div>
                        <div className={`mt-0.5 text-[11px] ${textMuted}`}>
                          Ollama · agy · codex · claude로 연결 맥락까지 질문해요
                        </div>
                      </div>
                    </button>
                  </div>
                </div>

                {/* Attention Needed + Active Tasks */}
                <div className="grid gap-5 md:grid-cols-2">
                  {/* Friendly Hygiene Alerts */}
                  <div className={`rounded-2xl border p-5 ${surfaceCard}`}>
                    <div className="flex items-center justify-between">
                      <h2 className="flex items-center gap-2 text-sm font-semibold">
                        <AlertCircle className="h-4 w-4 text-rose-500" />
                        지금 확인하면 좋은 항목
                      </h2>
                      <button
                        onClick={() => setActiveTab('map')}
                        className="text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                      >
                        전체 보기
                      </button>
                    </div>
                    <div className="mt-3 space-y-2.5">
                      {diagnostics?.items.slice(0, 4).map((d) => (
                        <button
                          key={d.id}
                          onClick={() => d.nodeIds[0] && handleSimulateImpact(d.nodeIds[0])}
                          className={`w-full rounded-xl border p-3 text-left transition ${
                            d.severity === 'error'
                              ? isDark
                                ? 'border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/15'
                                : 'border-rose-200 bg-rose-50/70 hover:bg-rose-50'
                              : isDark
                                ? 'border-amber-500/25 bg-amber-500/10 hover:bg-amber-500/15'
                                : 'border-amber-200 bg-amber-50/70 hover:bg-amber-50'
                          }`}
                        >
                          <div className="text-xs font-semibold">{d.title}</div>
                          <div className={`mt-1 text-[12px] leading-relaxed ${textMuted}`}>{d.detail}</div>
                        </button>
                      ))}
                      {(!diagnostics || diagnostics.items.length === 0) && (
                        <div className="rounded-xl bg-emerald-500/10 p-4 text-xs text-emerald-700 dark:text-emerald-300">
                          멋져요! 모든 할 일과 결정이 근거·목표와 깔끔하게 연결되어 있어요.
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Active Tasks Snapshot */}
                  <div className={`rounded-2xl border p-5 ${surfaceCard}`}>
                    <div className="flex items-center justify-between">
                      <h2 className="flex items-center gap-2 text-sm font-semibold">
                        <CheckCircle2 className="h-4 w-4 text-indigo-500" />
                        진행 중인 할 일
                      </h2>
                      <button
                        onClick={() => setActiveTab('tasks')}
                        className="text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                      >
                        보드 열기
                      </button>
                    </div>
                    <div className="mt-3 space-y-2">
                      {activeIssues.slice(0, 5).map((iss) => {
                        const hasWarn = diagnosticNodeIds.has(iss.id);
                        return (
                          <button
                            key={iss.id}
                            onClick={() => {
                              setSelectedId(iss.id);
                              setActiveTab('notes');
                            }}
                            className={`flex w-full items-center justify-between rounded-xl border p-3 text-left transition ${
                              isDark
                                ? 'border-white/10 hover:bg-white/5'
                                : 'border-[#ECE9E2] hover:bg-[#FAF9F6]'
                            }`}
                          >
                            <div className="min-w-0 pr-2">
                              <div className="truncate text-xs font-semibold">{iss.title}</div>
                              <div className={`mt-0.5 flex items-center gap-2 text-[11px] ${textMuted}`}>
                                <span>{STATUS_KO[iss.status] || iss.status}</span>
                                <span>·</span>
                                <span>우선순위 {PRIORITY_KO[iss.priority]}</span>
                              </div>
                            </div>
                            {hasWarn && (
                              <span className="shrink-0 rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold text-rose-600 dark:text-rose-300">
                                확인 필요
                              </span>
                            )}
                          </button>
                        );
                      })}
                      {activeIssues.length === 0 && (
                        <div className={`rounded-xl p-4 text-xs ${textMuted}`}>
                          등록된 할 일이 아직 없어요. 새 할 일을 만들어 보세요.
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: NOTES (CALM OBSIDIAN-LIKE STUDIO) */}
          {activeTab === 'notes' && (
            <div className="flex min-w-0 flex-1">
              {/* Clean Note List */}
              <div
                className={`flex w-72 shrink-0 flex-col border-r ${
                  isDark ? 'border-white/10 bg-[#141720]' : 'border-[#E7E4DC] bg-[#F6F5F0]'
                }`}
              >
                <div className="flex flex-wrap gap-1 border-b border-black/5 p-2.5 dark:border-white/10">
                  {(['all', 'signal', 'decision', 'issue', 'entity', 'outcome'] as const).map((f) => (
                    <button
                      key={f}
                      onClick={() => setNoteTypeFilter(f)}
                      className={`rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                        noteTypeFilter === f
                          ? 'bg-indigo-600 text-white'
                          : `${textMuted} hover:bg-black/5 dark:hover:bg-white/5`
                      }`}
                    >
                      {f === 'all' ? '전체' : TYPE_INFO[f].shortKo}
                    </button>
                  ))}
                </div>
                <div className="flex-1 space-y-1.5 overflow-y-auto p-2">
                  {filteredNotes.map((n) => {
                    const active = selectedId === n.id;
                    return (
                      <button
                        key={n.id}
                        onClick={() => setSelectedId(n.id)}
                        className={`w-full rounded-xl border p-3 text-left transition ${
                          active
                            ? isDark
                              ? 'border-indigo-400/50 bg-indigo-500/15'
                              : 'border-indigo-300 bg-white shadow-xs'
                            : isDark
                              ? 'border-transparent hover:bg-white/5'
                              : 'border-transparent hover:bg-white/70'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="flex items-center gap-1.5 font-medium">
                            <span className={`h-2 w-2 rounded-full ${TYPE_INFO[n.type].dot}`} />
                            <span className={textMuted}>{TYPE_INFO[n.type].shortKo}</span>
                          </span>
                          <span className={`text-[10px] ${textMuted}`}>{STATUS_KO[n.status] || n.status}</span>
                        </div>
                        <div className="mt-1 line-clamp-2 text-[13px] font-medium leading-snug">{n.title}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Spacious Paper Editor */}
              <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
                {selectedNode ? (
                  <>
                    <div
                      className={`flex flex-wrap items-center justify-between gap-2 border-b px-6 py-3 ${
                        isDark ? 'border-white/10' : 'border-[#EAE7DF]'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded-lg border px-2 py-0.5 text-xs font-semibold ${
                            isDark ? TYPE_INFO[selectedNode.type].pillDark : TYPE_INFO[selectedNode.type].pillLight
                          }`}
                        >
                          {TYPE_INFO[selectedNode.type].labelKo} · {selectedNode.id}
                        </span>
                        <select
                          aria-label="상태"
                          value={selectedNode.status}
                          onChange={(e) => handleUpdateNode(selectedNode.id, { status: e.target.value }, '상태 변경')}
                          className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${inputBg}`}
                        >
                          {Object.entries(STATUS_KO).map(([k, v]) => (
                            <option key={k} value={k}>
                              {v}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label="우선순위"
                          value={selectedNode.priority}
                          onChange={(e) =>
                            handleUpdateNode(selectedNode.id, { priority: e.target.value as Priority }, '우선순위 변경')
                          }
                          className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${inputBg}`}
                        >
                          {PRIORITIES.map((p) => (
                            <option key={p} value={p}>
                              우선순위: {PRIORITY_KO[p]}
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
                            className="rounded-xl bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-700 hover:bg-amber-500/25 dark:text-amber-300"
                          >
                            + 결정으로 이어가기
                          </button>
                        )}
                        {(selectedNode.type === 'decision' || selectedNode.type === 'signal') && (
                          <button
                            onClick={() =>
                              handleCreateNode('issue', { sourceId: selectedNode.id, relation: 'spawns' })
                            }
                            className="rounded-xl bg-indigo-500/15 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-500/25 dark:text-indigo-300"
                          >
                            + 할 일 만들기
                          </button>
                        )}
                        <button
                          onClick={() => handleSimulateImpact(selectedNode.id)}
                          className="flex items-center gap-1 rounded-xl bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-500/25 dark:text-rose-300"
                        >
                          <Zap className="h-3.5 w-3.5" /> 이게 바뀌면?
                        </button>
                        <button
                          onClick={() => handleDeleteNode(selectedNode.id)}
                          className={`rounded-xl p-1.5 ${textMuted} hover:bg-rose-500/10 hover:text-rose-500`}
                          title="삭제"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    <div className="flex-1 overflow-y-auto px-8 py-6">
                      <div className="mx-auto max-w-2xl">
                        <input
                          aria-label="제목"
                          value={selectedNode.title}
                          onChange={(e) => handleUpdateNode(selectedNode.id, { title: e.target.value })}
                          className="w-full bg-transparent text-2xl font-bold tracking-tight outline-none"
                          placeholder="제목을 입력하세요"
                        />
                        <p className={`mt-2 text-xs ${textMuted}`}>
                          본문에 <code className="rounded bg-indigo-500/10 px-1 py-0.5 text-indigo-600 dark:text-indigo-300">[[supports:DEC-01]]</code>처럼 적으면 연결 지도에 자동으로 이어져요.
                        </p>
                        <textarea
                          aria-label="본문"
                          value={selectedNode.body}
                          onChange={(e) => handleUpdateNode(selectedNode.id, { body: e.target.value })}
                          rows={12}
                          className={`mt-4 w-full rounded-2xl border p-5 text-[14px] leading-7 outline-none focus:border-indigo-400 ${surfaceCard}`}
                          placeholder="생각, 회의 내용, 근거를 자유롭게 적어보세요..."
                        />

                        {parseWikiLinks(selectedNode.body).length > 0 && (
                          <div className={`mt-4 rounded-2xl border p-4 ${surfaceCard}`}>
                            <div className={`text-xs font-semibold ${textMuted}`}>본문 속 연결 링크</div>
                            <div className="mt-2 flex flex-wrap gap-2">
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
                                  className="rounded-full bg-indigo-500/10 px-3 py-1 text-xs font-medium text-indigo-600 hover:bg-indigo-500/20 dark:text-indigo-300"
                                >
                                  {wl.relation ? `${RELATION_KO[wl.relation]} · ` : ''}
                                  {wl.target}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </>
                ) : (
                  <div className={`flex flex-1 items-center justify-center text-sm ${textMuted}`}>
                    왼쪽에서 항목을 선택하거나 새 메모를 작성해 보세요.
                  </div>
                )}
              </div>

              {/* Friendly Connections Drawer */}
              <div
                className={`w-72 shrink-0 overflow-y-auto border-l p-4 ${
                  isDark ? 'border-white/10 bg-[#141720]' : 'border-[#E7E4DC] bg-[#F6F5F0]'
                }`}
              >
                <div className="text-xs font-semibold">연결된 항목</div>
                {selectedNode && (
                  <div className={`mt-3 space-y-2 rounded-2xl border p-3 ${surfaceCard}`}>
                    <div className={`text-[11px] font-medium ${textMuted}`}>다른 항목과 연결하기</div>
                    <select
                      aria-label="관계 유형"
                      value={newEdgeRel}
                      onChange={(e) => setNewEdgeRel(e.target.value as RelationType)}
                      className={`w-full rounded-lg border px-2.5 py-1.5 text-xs ${inputBg}`}
                    >
                      {RELATIONS.map((r) => (
                        <option key={r} value={r}>
                          {RELATION_KO[r]} ({r})
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="연결 대상"
                      value={newEdgeTarget}
                      onChange={(e) => setNewEdgeTarget(e.target.value)}
                      className={`w-full rounded-lg border px-2.5 py-1.5 text-xs ${inputBg}`}
                    >
                      <option value="">대상 선택...</option>
                      {nodes
                        .filter((n) => n.id !== selectedNode.id)
                        .map((n) => (
                          <option key={n.id} value={n.id}>
                            [{TYPE_INFO[n.type].shortKo}] {n.title.slice(0, 22)}
                          </option>
                        ))}
                    </select>
                    <button
                      onClick={handleAddEdge}
                      disabled={!newEdgeTarget}
                      className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-600 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-40"
                    >
                      <Link2 className="h-3.5 w-3.5" /> 연결 추가
                    </button>
                  </div>
                )}

                <div className="mt-5">
                  <div className={`text-[11px] font-semibold ${textMuted}`}>
                    이어지는 항목 ({outgoingEdges.length})
                  </div>
                  <div className="mt-2 space-y-2">
                    {outgoingEdges.map((e) => {
                      const target = nodesMap.get(e.targetId);
                      return (
                        <div
                          key={e.id}
                          className={`flex items-start justify-between rounded-xl border p-2.5 text-xs ${surfaceCard}`}
                        >
                          <button onClick={() => setSelectedId(e.targetId)} className="text-left">
                            <span className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-300">
                              {RELATION_KO[e.relation]}
                            </span>
                            <div className="mt-0.5 font-medium">{target?.title || e.targetId}</div>
                          </button>
                          <button onClick={() => handleDeleteEdge(e.id)} className="text-stone-400 hover:text-rose-500">
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="mt-5">
                  <div className={`text-[11px] font-semibold ${textMuted}`}>
                    이 항목의 근거 · 출처 ({incomingEdges.length})
                  </div>
                  <div className="mt-2 space-y-2">
                    {incomingEdges.map((e) => {
                      const src = nodesMap.get(e.sourceId);
                      return (
                        <button
                          key={e.id}
                          onClick={() => setSelectedId(e.sourceId)}
                          className={`w-full rounded-xl border p-2.5 text-left text-xs transition hover:border-indigo-300 ${surfaceCard}`}
                        >
                          <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-300">
                            ← {RELATION_KO[e.relation]}
                          </span>
                          <div className="mt-0.5 font-medium">{src?.title || e.sourceId}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: TASKS (CLEAN LINEAR BOARD) */}
          {activeTab === 'tasks' && (
            <div className="flex min-w-0 flex-1 flex-col p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold">할 일 보드</h2>
                  <p className={`text-xs ${textMuted}`}>
                    각 할 일이 어떤 결정에서 나왔고, 어떤 목표에 기여하는지 바로 확인하세요.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <div
                    className={`flex rounded-xl border p-0.5 text-xs ${
                      isDark ? 'border-white/10 bg-[#1A1E29]' : 'border-[#E4E0D7] bg-[#F2F0EB]'
                    }`}
                  >
                    <button
                      onClick={() => setTaskViewMode('board')}
                      className={`rounded-lg px-3 py-1 font-medium ${
                        taskViewMode === 'board'
                          ? isDark
                            ? 'bg-white/10 text-white'
                            : 'bg-white shadow-xs'
                          : textMuted
                      }`}
                    >
                      칸반 보드
                    </button>
                    <button
                      onClick={() => setTaskViewMode('list')}
                      className={`rounded-lg px-3 py-1 font-medium ${
                        taskViewMode === 'list'
                          ? isDark
                            ? 'bg-white/10 text-white'
                            : 'bg-white shadow-xs'
                          : textMuted
                      }`}
                    >
                      리스트
                    </button>
                  </div>
                  <button
                    onClick={() => handleCreateNode('issue')}
                    className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
                  >
                    <Plus className="h-3.5 w-3.5" /> 새 할 일
                  </button>
                </div>
              </div>

              {taskViewMode === 'board' ? (
                <div className="grid min-h-0 flex-1 grid-cols-5 gap-3.5 overflow-x-auto">
                  {ISSUE_COLUMNS.map((col) => {
                    const colIssues = issueNodes.filter((n) => n.status === col);
                    return (
                      <div
                        key={col}
                        className={`flex min-w-[175px] flex-col rounded-2xl border p-2.5 ${
                          isDark ? 'border-white/10 bg-[#151821]' : 'border-[#EAE7DF] bg-[#F3F1EC]'
                        }`}
                      >
                        <div className="mb-2 flex items-center justify-between px-1.5 text-xs font-semibold">
                          <span>{STATUS_KO[col]}</span>
                          <span className={`text-[11px] ${textMuted}`}>{colIssues.length}</span>
                        </div>
                        <div className="flex-1 space-y-2.5 overflow-y-auto">
                          {colIssues.map((iss) => {
                            const parents = edges.filter((e) => e.targetId === iss.id);
                            const outs = edges.filter(
                              (e) => e.sourceId === iss.id && nodesMap.get(e.targetId)?.type === 'outcome',
                            );
                            return (
                              <div key={iss.id} className={`rounded-xl border p-3.5 transition ${surfaceCard}`}>
                                <div className="flex items-center justify-between">
                                  <button
                                    onClick={() => {
                                      setSelectedId(iss.id);
                                      setActiveTab('notes');
                                    }}
                                    className="font-mono text-[11px] font-semibold text-indigo-600 hover:underline dark:text-indigo-300"
                                  >
                                    {iss.id}
                                  </button>
                                  <span
                                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                      iss.priority === 'urgent'
                                        ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                                        : iss.priority === 'high'
                                          ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                          : isDark
                                            ? 'bg-white/10 text-slate-300'
                                            : 'bg-stone-100 text-stone-600'
                                    }`}
                                  >
                                    {PRIORITY_KO[iss.priority]}
                                  </span>
                                </div>
                                <div className="mt-1.5 text-[13px] font-semibold leading-snug">{iss.title}</div>

                                <div className="mt-2.5 flex flex-wrap gap-1.5">
                                  {parents.length > 0 ? (
                                    parents.slice(0, 2).map((p) => (
                                      <span
                                        key={p.id}
                                        className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                                          p.relation === 'blocks'
                                            ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                                            : isDark
                                              ? 'bg-white/5 text-slate-300'
                                              : 'bg-stone-100 text-stone-600'
                                        }`}
                                      >
                                        {p.sourceId} · {RELATION_KO[p.relation]}
                                      </span>
                                    ))
                                  ) : (
                                    <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                                      근거 연결 필요
                                    </span>
                                  )}
                                  {outs.map((o) => (
                                    <span
                                      key={o.id}
                                      className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300"
                                    >
                                      목표 {o.targetId}
                                    </span>
                                  ))}
                                </div>

                                <div className="mt-3 flex items-center justify-between border-t border-black/5 pt-2.5 dark:border-white/5">
                                  <select
                                    aria-label={`${iss.id} 상태 변경`}
                                    value={iss.status}
                                    onChange={(e) => handleUpdateNode(iss.id, { status: e.target.value }, '보드에서 상태 변경')}
                                    className={`rounded-lg border px-2 py-0.5 text-[11px] ${inputBg}`}
                                  >
                                    {ISSUE_COLUMNS.map((s) => (
                                      <option key={s} value={s}>
                                        {STATUS_KO[s]}
                                      </option>
                                    ))}
                                  </select>
                                  <button
                                    onClick={() => handleSimulateImpact(iss.id)}
                                    className="text-[11px] font-medium text-indigo-600 hover:underline dark:text-indigo-300"
                                  >
                                    영향 보기 →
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
                <div className={`flex-1 overflow-auto rounded-2xl border ${surfaceCard}`}>
                  <table className="w-full text-left text-xs">
                    <thead className={`border-b ${isDark ? 'border-white/10' : 'border-[#EAE7DF]'} ${textMuted}`}>
                      <tr>
                        <th className="px-4 py-3">번호</th>
                        <th className="px-4 py-3">할 일</th>
                        <th className="px-4 py-3">상태</th>
                        <th className="px-4 py-3">우선순위</th>
                        <th className="px-4 py-3">연결된 근거</th>
                        <th className="px-4 py-3">영향도</th>
                      </tr>
                    </thead>
                    <tbody className={`divide-y ${isDark ? 'divide-white/5' : 'divide-[#F0EDE6]'}`}>
                      {issueNodes.map((iss) => {
                        const parents = edges.filter((e) => e.targetId === iss.id);
                        return (
                          <tr key={iss.id} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.02]">
                            <td className="px-4 py-3 font-mono font-semibold text-indigo-600 dark:text-indigo-300">
                              {iss.id}
                            </td>
                            <td className="px-4 py-3 font-medium">{iss.title}</td>
                            <td className="px-4 py-3">
                              <select
                                aria-label={`${iss.id} 상태`}
                                value={iss.status}
                                onChange={(e) => handleUpdateNode(iss.id, { status: e.target.value })}
                                className={`rounded-lg border px-2 py-1 text-xs ${inputBg}`}
                              >
                                {ISSUE_COLUMNS.map((s) => (
                                  <option key={s} value={s}>
                                    {STATUS_KO[s]}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="px-4 py-3">{PRIORITY_KO[iss.priority]}</td>
                            <td className="px-4 py-3">
                              {parents.length > 0 ? (
                                parents.map((p) => `${p.sourceId}(${RELATION_KO[p.relation]})`).join(', ')
                              ) : (
                                <span className="text-amber-600 dark:text-amber-300">근거 미연결</span>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <button
                                onClick={() => handleSimulateImpact(iss.id)}
                                className="font-medium text-indigo-600 hover:underline dark:text-indigo-300"
                              >
                                이게 바뀌면?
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

          {/* TAB 4: CONNECTION MAP (ONTOLOGY & IMPACT) */}
          {activeTab === 'map' && (
            <div className="flex min-w-0 flex-1">
              <div className="flex min-w-0 flex-1 flex-col p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold">연결 지도</h2>
                    <p className={`text-xs ${textMuted}`}>
                      카드를 클릭한 뒤 “이게 바뀌면?”을 눌러 연쇄 영향을 바로 확인해 보세요.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {selectedNode && (
                      <button
                        onClick={() => handleSimulateImpact(selectedNode.id)}
                        className="flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-amber-600"
                      >
                        <Zap className="h-3.5 w-3.5" />
                        “{selectedNode.title.slice(0, 14)}…” 바뀌면?
                      </button>
                    )}
                    {impactReport && (
                      <button
                        onClick={() => setImpactReport(null)}
                        className={`rounded-xl border px-3 py-1.5 text-xs font-medium ${
                          isDark ? 'border-white/10 hover:bg-white/5' : 'border-[#E4E0D7] bg-white hover:bg-stone-50'
                        }`}
                      >
                        영향 보기 닫기
                      </button>
                    )}
                  </div>
                </div>

                {impactReport && (
                  <div
                    className={`mb-3 rounded-2xl border p-3.5 text-xs ${
                      isDark
                        ? 'border-amber-500/35 bg-amber-500/10'
                        : 'border-amber-200 bg-amber-50/90'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-amber-800 dark:text-amber-200">
                        ⚡ “{impactReport.root.title}” 항목이 바뀌면 총 {impactReport.hits.length}개 항목에 영향이 있어요
                      </span>
                      <span className={`text-[11px] ${textMuted}`}>
                        진행 중 할 일 <strong>{impactReport.affectedOpenIssues.length}건</strong> · 목표{' '}
                        <strong>{impactReport.affectedOutcomes.length}건</strong>
                      </span>
                    </div>
                  </div>
                )}

                <div className="min-h-0 flex-1">
                  <OntologyGraph
                    nodes={nodes}
                    edges={edges}
                    selectedId={selectedId}
                    impactReport={impactReport}
                    diagnosticNodeIds={diagnosticNodeIds}
                    isDark={isDark}
                    onSelect={(id) => setSelectedId(id)}
                  />
                </div>
              </div>

              {/* Clean Right Inspector + Collapsible Engineering Accordion */}
              <div
                className={`flex w-80 shrink-0 flex-col border-l p-4 ${
                  isDark ? 'border-white/10 bg-[#141720]' : 'border-[#E7E4DC] bg-[#F6F5F0]'
                }`}
              >
                {selectedNode && (
                  <div className={`mb-4 rounded-2xl border p-3.5 ${surfaceCard}`}>
                    <div className="flex items-center justify-between">
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                          isDark ? TYPE_INFO[selectedNode.type].pillDark : TYPE_INFO[selectedNode.type].pillLight
                        }`}
                      >
                        {TYPE_INFO[selectedNode.type].shortKo} · {selectedNode.id}
                      </span>
                      <button
                        onClick={() => setActiveTab('notes')}
                        className="text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-300"
                      >
                        메모 열기 →
                      </button>
                    </div>
                    <div className="mt-2 text-[13px] font-semibold">{selectedNode.title}</div>
                    <p className={`mt-1 line-clamp-3 text-xs leading-relaxed ${textMuted}`}>
                      {selectedNode.body || '아직 본문이 비어 있어요.'}
                    </p>
                  </div>
                )}

                <div className="flex-1 overflow-y-auto">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold">자동 점검 ({diagnostics?.items.length ?? 0})</span>
                    <span className={`text-[11px] ${textMuted}`}>건강도 {diagnostics?.healthScore ?? 100}점</span>
                  </div>
                  <div className="mt-2.5 space-y-2">
                    {diagnostics?.items.map((d) => (
                      <button
                        key={d.id}
                        onClick={() => d.nodeIds[0] && handleSimulateImpact(d.nodeIds[0])}
                        className={`w-full rounded-xl border p-3 text-left transition ${surfaceCard} hover:border-indigo-300`}
                      >
                        <div className="text-xs font-semibold">{d.title}</div>
                        <div className={`mt-1 text-[11px] leading-relaxed ${textMuted}`}>{d.detail}</div>
                      </button>
                    ))}
                  </div>

                  {/* Collapsible Engineering Details (SQLite + Audit Trail) */}
                  <div className="mt-5 border-t border-black/10 pt-3 dark:border-white/10">
                    <button
                      onClick={() => setShowTechDetails((v) => !v)}
                      className={`flex w-full items-center justify-between text-xs font-medium ${textMuted}`}
                    >
                      <span className="flex items-center gap-1.5">
                        <Database className="h-3.5 w-3.5" />
                        개발자 상세 (SQLite · 변경 이력)
                      </span>
                      {showTechDetails ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                    </button>

                    {showTechDetails && (
                      <div className="mt-2.5 space-y-2 text-[11px]">
                        <div className={`rounded-xl border p-2.5 font-mono text-[10px] ${surfaceCard}`}>
                          <div>Engine: SQLite {sqliteVersion} WASM</div>
                          <div>Diagnostics CTE: {diagnostics?.latencyMs ?? 0}ms</div>
                          {impactReport && <div>Impact CTE: {impactReport.latencyMs}ms</div>}
                        </div>
                        <div className="space-y-1.5">
                          {events.slice(0, 8).map((ev) => (
                            <div key={ev.id} className={`rounded-lg border px-2.5 py-1.5 ${surfaceCard}`}>
                              <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                                <span className="shrink-0 text-indigo-600 dark:text-indigo-300">{ev.eventType}</span>
                                <span className={`truncate ${textMuted}`}>{ev.subjectId}</span>
                              </div>
                              <div className={`truncate text-[10px] ${textMuted}`}>{ev.reason}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: AI ASSISTANT (OLLAMA / AGY / CODEX / CLAUDE + GRAPHRAG) */}
          {activeTab === 'ai' && (
            <div className="flex-1 overflow-y-auto px-6 py-6">
              <div className="mx-auto max-w-5xl space-y-5">
                {/* Local AI Engine Picker Card */}
                <section className={`rounded-2xl border p-5 ${surfaceCard}`}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="flex items-center gap-2 text-base font-bold">
                        <Cpu className="h-4 w-4 text-indigo-500" />
                        AI 비서 & 로컬 모델 연동
                      </h2>
                      <p className={`mt-0.5 text-xs ${textMuted}`}>
                        내 맥에 설치·로그인된 Ollama · agy · codex · claude를 선택하거나, 오프라인으로 즉시 비교해 볼 수 있어요.
                      </p>
                    </div>
                  </div>

                  {/* Engine Selector Pills */}
                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => setAiEngine('offline')}
                      className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                        aiEngine === 'offline'
                          ? 'border-indigo-500 bg-indigo-600 text-white'
                          : `${surfaceCard} ${textMuted}`
                      }`}
                    >
                      ⚡ 오프라인 즉시 분석 (0ms)
                    </button>

                    {(['ollama', 'agy', 'claude', 'codex'] as const).map((eng) => {
                      const info = localProviders.find((p) => p.id === eng);
                      const available = Boolean(bridgeAvailable && info?.available);
                      const active = aiEngine === eng;
                      return (
                        <button
                          key={eng}
                          disabled={!available}
                          onClick={() => setAiEngine(eng)}
                          className={`flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                            active
                              ? 'border-indigo-500 bg-indigo-600 text-white'
                              : available
                                ? `${surfaceCard} hover:border-indigo-400`
                                : `cursor-not-allowed opacity-45 ${surfaceCard}`
                          }`}
                          title={info?.detail || '로컬 실행(npm run dev) 시 자동 연동됩니다'}
                        >
                          <span
                            className={`h-2 w-2 rounded-full ${available ? 'bg-emerald-400' : 'bg-stone-400'}`}
                          />
                          <span>{eng === 'ollama' ? 'Ollama' : eng === 'agy' ? 'agy CLI' : eng === 'claude' ? 'Claude CLI' : 'Codex CLI'}</span>
                        </button>
                      );
                    })}

                    {aiEngine === 'ollama' && ollamaInfo?.models && ollamaInfo.models.length > 0 && (
                      <select
                        aria-label="Ollama 모델"
                        value={ollamaModel}
                        onChange={(e) => setOllamaModel(e.target.value)}
                        className={`rounded-xl border px-2.5 py-1.5 text-xs ${inputBg}`}
                      >
                        {ollamaInfo.models.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  {/* Query Input */}
                  <div className="mt-4 flex gap-2">
                    <input
                      aria-label="AI에게 질문하기"
                      value={askQuery}
                      onChange={(e) => setAskQuery(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleRunAsk()}
                      placeholder="예: 일본 고객 보안 요구 때문에 막힌 일과 영향받는 목표는?"
                      className={`flex-1 rounded-xl border px-4 py-2.5 text-sm outline-none focus:border-indigo-400 ${inputBg}`}
                    />
                    <button
                      onClick={() => handleRunAsk()}
                      disabled={askLoading}
                      className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                    >
                      {askLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                      질문하기
                    </button>
                  </div>

                  {/* Quick Sample Questions */}
                  <div className="mt-3 flex flex-wrap gap-2">
                    {EVAL_CASES.filter((c) => c.workspaceId === currentTemplateId)
                      .slice(0, 3)
                      .map((c) => (
                        <button
                          key={c.id}
                          onClick={() => handleRunAsk(c.query)}
                          className={`rounded-full border px-3 py-1 text-xs transition ${
                            isDark
                              ? 'border-white/10 bg-white/[0.03] text-slate-300 hover:border-indigo-400'
                              : 'border-[#E6E2D8] bg-[#FAF9F6] text-stone-700 hover:border-indigo-400'
                          }`}
                        >
                          {c.query}
                        </button>
                      ))}
                  </div>

                  {askError && (
                    <div className="mt-3 rounded-xl bg-rose-500/10 p-3 text-xs text-rose-600 dark:text-rose-300">
                      로컬 AI 호출 오류: {askError} (아래 검색 근거 비교는 정상 표시됩니다)
                    </div>
                  )}

                  {/* Side-by-Side Comparison */}
                  {comparison && (
                    <div className="mt-5 grid gap-4 md:grid-cols-2">
                      {/* Left: Normal Flat Search */}
                      <div
                        className={`rounded-2xl border p-4 ${
                          isDark ? 'border-white/10 bg-[#141720]' : 'border-[#E7E4DC] bg-[#FAF9F6]'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold">일반 문서 검색만 썼을 때</span>
                          <span className={`text-[11px] ${textMuted}`}>
                            {comparison.flat.hits.length}개 문서
                          </span>
                        </div>

                        {liveAsk && (
                          <div className={`mt-3 rounded-xl border p-3.5 text-xs leading-relaxed ${surfaceCard}`}>
                            <div className={`mb-1 text-[10px] font-semibold ${textMuted}`}>
                              {liveAsk.engine} ({liveAsk.model} · {(liveAsk.flatLatencyMs / 1000).toFixed(1)}s)
                            </div>
                            {liveAsk.flatAnswer}
                          </div>
                        )}

                        <div className="mt-3 space-y-2">
                          {comparison.flat.hits.map((h) => (
                            <div key={h.node.id} className={`rounded-xl border p-2.5 text-xs ${surfaceCard}`}>
                              <span className={`text-[10px] font-semibold ${textMuted}`}>
                                {TYPE_INFO[h.node.type].shortKo} · {h.node.id}
                              </span>
                              <div className="mt-0.5 font-medium">{h.node.title}</div>
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Right: Haru Ontology GraphRAG */}
                      <div
                        className={`rounded-2xl border p-4 ${
                          isDark
                            ? 'border-indigo-500/40 bg-indigo-500/[0.07]'
                            : 'border-indigo-200 bg-indigo-50/50'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-indigo-700 dark:text-indigo-200">
                            ✨ KotoHub 연결 지도(온톨로지)까지 읽었을 때
                          </span>
                          <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                            +{comparison.newlySurfacedIds.length}개 연쇄 근거 추가 발견
                          </span>
                        </div>

                        {liveAsk && (
                          <div className={`mt-3 rounded-xl border border-indigo-300/60 p-3.5 text-xs leading-relaxed ${surfaceCard}`}>
                            <div className="mb-1 text-[10px] font-semibold text-indigo-600 dark:text-indigo-300">
                              {liveAsk.engine} ({liveAsk.model} · {(liveAsk.graphLatencyMs / 1000).toFixed(1)}s)
                            </div>
                            {liveAsk.graphAnswer}
                          </div>
                        )}

                        <div className="mt-3 space-y-2">
                          {comparison.graph.hits.map((h) => {
                            const isNew = comparison.newlySurfacedIds.includes(h.node.id);
                            return (
                              <div
                                key={h.node.id}
                                className={`rounded-xl border p-2.5 text-xs ${
                                  isNew
                                    ? isDark
                                      ? 'border-emerald-500/40 bg-emerald-500/10'
                                      : 'border-emerald-300 bg-emerald-50/80'
                                    : surfaceCard
                                }`}
                              >
                                <div className="flex items-center justify-between text-[10px]">
                                  <span className="font-semibold text-indigo-600 dark:text-indigo-300">
                                    {TYPE_INFO[h.node.type].shortKo} · {h.node.id}
                                  </span>
                                  {isNew && (
                                    <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                                      연결 지도로 발견
                                    </span>
                                  )}
                                </div>
                                <div className="mt-0.5 font-medium">{h.node.title}</div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}
                </section>

                {/* Collapsible 18-Case Benchmark (For Engineering / Interview Showcase) */}
                <section className={`rounded-2xl border p-5 ${surfaceCard}`}>
                  <button
                    onClick={() => setShowBenchDetails((v) => !v)}
                    className="flex w-full items-center justify-between text-left"
                  >
                    <div>
                      <h3 className="flex items-center gap-2 text-sm font-bold">
                        <Activity className="h-4 w-4 text-indigo-500" />
                        엔지니어링 검증: 18개 멀티홉 질문 정확도 벤치마크
                      </h3>
                      <p className={`mt-0.5 text-xs ${textMuted}`}>
                        일반 검색(BM25/Vector/Hybrid) 대비 KotoHub 온톨로지 검색의 정량 성능 비교표
                      </p>
                    </div>
                    {showBenchDetails ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                  </button>

                  {showBenchDetails && benchmark && (
                    <div className="mt-4 space-y-3">
                      <div className="flex justify-end">
                        <button
                          onClick={async () => {
                            await runIsolatedBenchmark();
                            showToast('18개 시나리오 벤치마크를 다시 측정했어요');
                          }}
                          className="rounded-xl bg-indigo-500/15 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-500/25 dark:text-indigo-300"
                        >
                          다시 측정하기
                        </button>
                      </div>
                      <div className="overflow-x-auto rounded-xl border border-black/10 dark:border-white/10">
                        <table className="w-full text-left text-xs">
                          <thead className={textMuted}>
                            <tr className="border-b border-black/5 dark:border-white/10">
                              <th className="px-3.5 py-2.5">검색 방식</th>
                              <th className="px-3.5 py-2.5 text-right">멀티홉 재현율</th>
                              <th className="px-3.5 py-2.5 text-right">핵심 홉 포착률</th>
                              <th className="px-3.5 py-2.5 text-right">인과 사슬 완성</th>
                              <th className="px-3.5 py-2.5 text-right">평균 토큰</th>
                              <th className="px-3.5 py-2.5 text-right">P95 속도</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-black/5 dark:divide-white/5">
                            {benchmark.summaries.map((s) => {
                              const isGraph = s.method === 'ontology_graphrag';
                              return (
                                <tr
                                  key={s.method}
                                  className={isGraph ? 'bg-indigo-500/10 font-semibold' : ''}
                                >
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
                    </div>
                  )}
                </section>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Cmd+K Quick Search Modal */}
      {cmdOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 pt-24 backdrop-blur-xs"
          onClick={() => setCmdOpen(false)}
        >
          <div
            className={`w-full max-w-lg overflow-hidden rounded-2xl border shadow-2xl ${surfaceCard}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center border-b border-black/10 px-4 py-3 dark:border-white/10">
              <Search className={`mr-2.5 h-4 w-4 ${textMuted}`} />
              <input
                autoFocus
                aria-label="빠른 검색"
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                placeholder="메모, 결정, 할 일 제목이나 태그로 검색..."
                className="flex-1 bg-transparent text-sm outline-none"
              />
            </div>
            <div className="max-h-80 overflow-y-auto p-2">
              {cmdMatches.map((n) => (
                <button
                  key={n.id}
                  onClick={() => {
                    setSelectedId(n.id);
                    setActiveTab('notes');
                    setCmdOpen(false);
                  }}
                  className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-xs hover:bg-black/5 dark:hover:bg-white/5"
                >
                  <span className="flex items-center gap-2.5">
                    <span className={`h-2 w-2 rounded-full ${TYPE_INFO[n.type].dot}`} />
                    <span className={`text-[11px] ${textMuted}`}>{TYPE_INFO[n.type].shortKo}</span>
                    <span className="font-medium">{n.title}</span>
                  </span>
                  <ArrowRight className={`h-3.5 w-3.5 ${textMuted}`} />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* AI Meeting Note Organizer Modal */}
      {ingestOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setIngestOpen(false)}
        >
          <div
            className={`w-full max-w-2xl rounded-2xl border p-6 shadow-2xl ${surfaceCard}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-indigo-500" />
                <h3 className="text-base font-bold">AI 회의록 · 메모 자동 정리</h3>
              </div>
              <button onClick={() => setIngestOpen(false)} className={textMuted}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className={`mt-1 text-xs ${textMuted}`}>
              현재 선택된 엔진(<strong>{aiEngine === 'offline' ? '오프라인 즉시 분석' : aiEngine}</strong>)으로 회의록을 메모·결정·할 일·목표로 정리하고, 승인 후에만 저장합니다.
            </p>

            <div className="mt-4 space-y-3">
              <input
                aria-label="회의록 제목"
                value={ingestTitle}
                onChange={(e) => setIngestTitle(e.target.value)}
                placeholder="회의록 또는 메모 제목"
                className={`w-full rounded-xl border px-3.5 py-2 text-sm outline-none ${inputBg}`}
              />
              <textarea
                aria-label="회의록 원문"
                value={ingestRaw}
                onChange={(e) => setIngestRaw(e.target.value)}
                rows={6}
                placeholder="회의록, 고객 피드백, 아이디어를 편하게 붙여넣으세요..."
                className={`w-full rounded-xl border p-3.5 text-xs leading-relaxed outline-none ${inputBg}`}
              />
              <button
                onClick={handleRunIngestProposal}
                disabled={ingestLoading}
                className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                {ingestLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                정리안 미리보기 만들기
              </button>
            </div>

            {ingestError && (
              <div className="mt-3 rounded-xl bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
                {ingestError}
              </div>
            )}

            {proposal && (
              <div
                className={`mt-4 rounded-2xl border p-4 text-xs ${
                  isDark ? 'border-emerald-500/35 bg-emerald-500/10' : 'border-emerald-200 bg-emerald-50/80'
                }`}
              >
                <div className="font-semibold text-emerald-800 dark:text-emerald-200">
                  이렇게 정리해 볼까요? ({proposal.nodes.length}개 항목 · {proposal.edges.length}개 연결)
                </div>
                <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
                  {proposal.nodes.map((n) => (
                    <div key={n.tempId} className={`rounded-xl border p-2.5 ${surfaceCard}`}>
                      <span className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-300">
                        {TYPE_INFO[n.type].shortKo}
                      </span>
                      <div className="mt-0.5 font-medium">{n.title}</div>
                    </div>
                  ))}
                </div>
                <div className="mt-4 flex justify-end gap-2">
                  <button
                    onClick={() => setProposal(null)}
                    className={`rounded-xl border px-3.5 py-1.5 text-xs font-medium ${surfaceCard}`}
                  >
                    취소
                  </button>
                  <button
                    onClick={handleCommitProposal}
                    className="rounded-xl bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                  >
                    승인하고 워크스페이스에 반영
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Create New Workspace Modal */}
      {newWsOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setNewWsOpen(false)}
        >
          <div
            className={`w-full max-w-md rounded-2xl border p-6 shadow-2xl ${surfaceCard}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">새 워크스페이스 만들기</h3>
              <button onClick={() => setNewWsOpen(false)} className={textMuted}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className={`mt-1 text-xs ${textMuted}`}>
              빈 공간으로 바로 시작하거나, 필요한 템플릿을 골라 추가할 수 있어요.
            </p>

            <div className="mt-4 space-y-3">
              <div>
                <label className="text-xs font-semibold">이름</label>
                <input
                  autoFocus
                  aria-label="새 워크스페이스 이름"
                  value={newWsName}
                  onChange={(e) => setNewWsName(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleCreateWorkspace()}
                  placeholder="예: 이직 준비, 신규 프로젝트, 팀 업무"
                  className={`mt-1.5 w-full rounded-xl border px-3.5 py-2 text-sm outline-none focus:border-indigo-400 ${inputBg}`}
                />
              </div>

              <div>
                <div className="text-xs font-semibold">시작 방식</div>
                <div className="mt-1.5 space-y-1.5">
                  {[
                    { id: 'blank' as const, title: '빈 공간으로 시작', desc: '아무것도 없는 깨끗한 공간에서 직접 작성' },
                    { id: 'po-pm' as const, title: 'AI 제품 기획 템플릿 (PO · PM)', desc: '고객 VoC → 가설 결정 → 스프린트 → KPI 예시 포함' },
                    { id: 'kr-jp-bd' as const, title: '한·일 B2B 확장 템플릿 (BD · FDE)', desc: '일본 고객 미팅·제휴 → PoC → ARR 예시 포함' },
                    { id: 'eng-ax' as const, title: 'AI · 데이터 플랫폼 템플릿 (개발 · AX)', desc: '장애 분석 → ADR → 배포 → SLA 예시 포함' },
                  ].map((opt) => {
                    const selected = newWsTemplate === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setNewWsTemplate(opt.id)}
                        className={`w-full rounded-xl border p-2.5 text-left transition ${
                          selected
                            ? isDark
                              ? 'border-indigo-400 bg-indigo-500/15'
                              : 'border-indigo-500 bg-indigo-50/70'
                            : isDark
                              ? 'border-white/10 hover:bg-white/5'
                              : 'border-[#E6E2D8] hover:bg-[#FAF9F6]'
                        }`}
                      >
                        <div className="text-xs font-semibold">{opt.title}</div>
                        <div className={`mt-0.5 text-[11px] ${textMuted}`}>{opt.desc}</div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                onClick={() => setNewWsOpen(false)}
                className={`rounded-xl border px-3.5 py-1.5 text-xs font-medium ${surfaceCard}`}
              >
                취소
              </button>
              <button
                onClick={handleCreateWorkspace}
                className="rounded-xl bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
              >
                워크스페이스 만들기
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div className="fixed right-5 bottom-5 z-50 rounded-xl bg-[#1F1D1A] px-4 py-2.5 text-xs font-medium text-white shadow-xl dark:bg-indigo-600">
          {toast}
        </div>
      )}
    </div>
  );
};
