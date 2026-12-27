import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import type { ImpactReport, NodeType, OntologyEdge, OntologyNode, RelationType } from '../core/types.js';

export type GraphItemKind = NodeType | 'topic';

const KIND_COLOR: Record<GraphItemKind, string> = {
  signal: '#0284C7', // sky
  decision: '#D97706', // amber
  issue: '#4F46E5', // indigo
  entity: '#0D9488', // teal
  outcome: '#059669', // emerald
  topic: '#B47B38', // warm ochre-brown (like Obsidian/reference topic hubs)
};

const RELATION_COLOR: Record<RelationType | 'tagged', string> = {
  supports: '#10B981',
  contradicts: '#F43F5E',
  spawns: '#6366F1',
  blocks: '#EF4444',
  depends_on: '#F59E0B',
  targets: '#0EA5E9',
  tagged: '#B47B38',
};

interface SimNode {
  id: string;
  kind: GraphItemKind;
  label: string;
  fullTitle: string;
  degree: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

interface SimEdge {
  id: string;
  source: string;
  target: string;
  relation: RelationType | 'tagged';
}

interface Props {
  nodes: OntologyNode[];
  edges: OntologyEdge[];
  activeKinds: Set<GraphItemKind>;
  selectedId: string | null;
  selectedTopic: string | null;
  impactReport: ImpactReport | null;
  diagnosticNodeIds: Set<string>;
  isDark: boolean;
  onSelectNode: (id: string) => void;
  onSelectTopic: (tag: string | null) => void;
}

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

function computeForceLayout(rawNodes: Omit<SimNode, 'x' | 'y' | 'vx' | 'vy'>[], rawEdges: SimEdge[]) {
  const width = 920;
  const height = 580;
  const cx = width / 2;
  const cy = height / 2;

  const nodes: SimNode[] = rawNodes.map((n, idx) => {
    const angle = (idx / Math.max(1, rawNodes.length)) * Math.PI * 2 + hashSeed(n.id) * 0.4;
    const radius = 110 + (1 - Math.min(1, n.degree / 8)) * 130 + hashSeed(`${n.id}:r`) * 40;
    return {
      ...n,
      x: cx + Math.cos(angle) * radius,
      y: cy + Math.sin(angle) * radius * 0.78,
      vx: 0,
      vy: 0,
    };
  });

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const iterations = 170;

  for (let iter = 0; iter < iterations; iter++) {
    const alpha = 1 - iter / iterations;

    // Pairwise Coulomb repulsion + gentle collision padding
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let distSq = dx * dx + dy * dy;
        if (distSq < 1) {
          dx = (hashSeed(`${a.id}${b.id}`) - 0.5) * 4;
          dy = (hashSeed(`${b.id}${a.id}`) - 0.5) * 4;
          distSq = dx * dx + dy * dy + 1;
        }
        const dist = Math.sqrt(distSq);
        const repulse = (3200 / distSq) * (0.45 + alpha * 0.55);
        const minDist = 64 + (a.degree + b.degree) * 2.2;
        const push = dist < minDist ? (minDist - dist) * 0.08 : 0;
        const fx = (dx / dist) * (repulse + push);
        const fy = (dy / dist) * (repulse + push);
        a.vx -= fx;
        a.vy -= fy;
        b.vx += fx;
        b.vy += fy;
      }
    }

    // Spring attraction along edges
    for (const e of rawEdges) {
      const a = byId.get(e.source);
      const b = byId.get(e.target);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const targetLen = e.relation === 'tagged' ? 92 : 112;
      const pull = (dist - targetLen) * 0.032;
      const fx = (dx / dist) * pull;
      const fy = (dy / dist) * pull;
      a.vx += fx;
      a.vy += fy;
      b.vx -= fx;
      b.vy -= fy;
    }

    // Center gravity (stronger for high-degree hubs so key concepts cluster near center)
    for (const n of nodes) {
      const gravity = 0.012 + Math.min(0.025, n.degree * 0.003);
      n.vx += (cx - n.x) * gravity;
      n.vy += (cy - n.y) * gravity;

      n.vx *= 0.82;
      n.vy *= 0.82;
      n.x = Math.max(58, Math.min(width - 58, n.x + n.vx));
      n.y = Math.max(46, Math.min(height - 46, n.y + n.vy));
    }
  }

  return { width, height, nodes };
}

export const NetworkGraph: React.FC<Props> = ({
  nodes,
  edges,
  activeKinds,
  selectedId,
  selectedTopic,
  impactReport,
  diagnosticNodeIds,
  isDark,
  onSelectNode,
  onSelectTopic,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [overrides, setOverrides] = useState<Record<string, { x: number; y: number }>>({});
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [panning, setPanning] = useState<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const graphData = useMemo(() => {
    const visibleNodes = nodes.filter((n) => activeKinds.has(n.type));
    const visibleIdSet = new Set(visibleNodes.map((n) => n.id));
    const simEdges: SimEdge[] = [];

    for (const e of edges) {
      if (visibleIdSet.has(e.sourceId) && visibleIdSet.has(e.targetId)) {
        simEdges.push({ id: e.id, source: e.sourceId, target: e.targetId, relation: e.relation });
      }
    }

    const topicMap = new Map<string, string[]>();
    if (activeKinds.has('topic')) {
      for (const n of visibleNodes) {
        for (const tag of n.tags) {
          const t = tag.trim();
          if (!t) continue;
          const list = topicMap.get(t) || [];
          list.push(n.id);
          topicMap.set(t, list);
        }
      }
    }

    const degreeCount = new Map<string, number>();
    for (const e of simEdges) {
      degreeCount.set(e.source, (degreeCount.get(e.source) || 0) + 1);
      degreeCount.set(e.target, (degreeCount.get(e.target) || 0) + 1);
    }

    const rawNodes: Omit<SimNode, 'x' | 'y' | 'vx' | 'vy'>[] = visibleNodes.map((n) => ({
      id: n.id,
      kind: n.type,
      label: n.title.length > 13 ? `${n.title.slice(0, 12)}…` : n.title,
      fullTitle: `${n.id} · ${n.title}`,
      degree: degreeCount.get(n.id) || 0,
    }));

    if (activeKinds.has('topic')) {
      for (const [tag, linkedIds] of topicMap.entries()) {
        const topicId = `TOPIC:${tag}`;
        rawNodes.push({
          id: topicId,
          kind: 'topic',
          label: tag,
          fullTitle: `#${tag} (${linkedIds.length}개 연결)`,
          degree: linkedIds.length,
        });
        for (const nid of linkedIds) {
          simEdges.push({
            id: `${nid}__tagged__${topicId}`,
            source: nid,
            target: topicId,
            relation: 'tagged',
          });
          degreeCount.set(nid, (degreeCount.get(nid) || 0) + 1);
        }
      }
      // Refresh degrees on real nodes after tag links
      for (const rn of rawNodes) {
        if (rn.kind !== 'topic') rn.degree = degreeCount.get(rn.id) || 0;
      }
    }

    const layout = computeForceLayout(rawNodes, simEdges);
    return { ...layout, edges: simEdges };
  }, [nodes, edges, activeKinds]);

  // Clear stale manual drag positions when graph membership changes significantly
  useEffect(() => {
    setOverrides({});
  }, [nodes.length, activeKinds]);

  // Attach non-passive wheel listener so pinch/scroll zoom never triggers passive preventDefault console warnings
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaY > 0 ? -0.1 : 0.1;
      setZoom((z) => Math.max(0.6, Math.min(2.2, Math.round((z + delta) * 100) / 100)));
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, []);

  const positionedMap = useMemo(() => {
    const map = new Map<string, SimNode>();
    for (const n of graphData.nodes) {
      const ov = overrides[n.id];
      map.set(n.id, ov ? { ...n, x: ov.x, y: ov.y } : n);
    }
    return map;
  }, [graphData.nodes, overrides]);

  const activeFocusId = hoveredId ?? (selectedTopic ? `TOPIC:${selectedTopic}` : selectedId);

  const neighborSet = useMemo(() => {
    const set = new Set<string>();
    if (!activeFocusId) return set;
    set.add(activeFocusId);
    for (const e of graphData.edges) {
      if (e.source === activeFocusId) set.add(e.target);
      if (e.target === activeFocusId) set.add(e.source);
    }
    return set;
  }, [activeFocusId, graphData.edges]);

  const impactHopMap = useMemo(() => {
    const map = new Map<string, number>();
    if (!impactReport) return map;
    map.set(impactReport.root.id, 0);
    for (const h of impactReport.hits) map.set(h.node.id, h.hop);
    return map;
  }, [impactReport]);

  const toSvgCoords = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    const scaleX = graphData.width / rect.width;
    const scaleY = graphData.height / rect.height;
    const rawX = (clientX - rect.left) * scaleX;
    const rawY = (clientY - rect.top) * scaleY;
    return {
      x: (rawX - pan.x - graphData.width / 2) / zoom + graphData.width / 2,
      y: (rawY - pan.y - graphData.height / 2) / zoom + graphData.height / 2,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (draggingId) {
      const pt = toSvgCoords(e.clientX, e.clientY);
      setOverrides((prev) => ({ ...prev, [draggingId]: pt }));
      return;
    }
    if (panning) {
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      const scaleX = graphData.width / rect.width;
      const scaleY = graphData.height / rect.height;
      setPan({
        x: panning.origX + (e.clientX - panning.startX) * scaleX,
        y: panning.origY + (e.clientY - panning.startY) * scaleY,
      });
    }
  };

  const handlePointerUp = () => {
    setDraggingId(null);
    setPanning(null);
  };

  const hasImpact = impactReport !== null;

  if (graphData.nodes.length === 0) {
    return (
      <div
        className={`flex h-full w-full flex-col items-center justify-center rounded-2xl border p-8 text-center ${
          isDark ? 'border-white/10 bg-[#141720] text-slate-400' : 'border-[#E7E4DC] bg-[#F7F6F3] text-stone-500'
        }`}
      >
        <p className="text-sm font-medium">표시할 노드가 아직 없어요.</p>
        <p className="mt-1 text-xs opacity-80">왼쪽에서 새 메모·결정·할 일을 만들거나 위 필터 칩을 켜보세요.</p>
      </div>
    );
  }

  return (
    <div
      className={`relative h-full w-full overflow-hidden rounded-2xl border transition-colors ${
        isDark ? 'border-white/10 bg-[#141720]' : 'border-[#E7E4DC] bg-[#F6F5F1]'
      }`}
    >
      {/* Subtle Zoom Controls */}
      <div
        className={`absolute right-3 bottom-3 z-10 flex items-center gap-1 rounded-xl border p-1 shadow-xs backdrop-blur ${
          isDark ? 'border-white/10 bg-[#1A1E29]/90 text-slate-300' : 'border-[#E4E0D7] bg-white/90 text-stone-600'
        }`}
      >
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(0.6, Math.round((z - 0.15) * 100) / 100))}
          className="rounded-lg p-1.5 hover:bg-black/5 dark:hover:bg-white/10"
          title="축소"
        >
          <ZoomOut className="h-3.5 w-3.5" />
        </button>
        <span className="min-w-[38px] text-center font-mono text-[10px]">{Math.round(zoom * 100)}%</span>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(2.2, Math.round((z + 0.15) * 100) / 100))}
          className="rounded-lg p-1.5 hover:bg-black/5 dark:hover:bg-white/10"
          title="확대"
        >
          <ZoomIn className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => {
            setZoom(1);
            setPan({ x: 0, y: 0 });
            setOverrides({});
          }}
          className="rounded-lg p-1.5 hover:bg-black/5 dark:hover:bg-white/10"
          title="화면 맞춤"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Drag Hint */}
      <div
        className={`pointer-events-none absolute bottom-3 left-3 z-10 rounded-lg px-2 py-1 text-[10px] ${
          isDark ? 'bg-black/30 text-slate-400' : 'bg-white/75 text-stone-500'
        }`}
      >
        원 크기 = 연결 수 · 노드 드래그 · 빈 곳 드래그로 이동
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${graphData.width} ${graphData.height}`}
        className={`block h-full w-full select-none ${panning ? 'cursor-grabbing' : 'cursor-grab'}`}
        onPointerDown={(e) => {
          if ((e.target as Element).tagName === 'svg') {
            setPanning({ startX: e.clientX, startY: e.clientY, origX: pan.x, origY: pan.y });
          }
        }}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
      >
        <g
          transform={`translate(${graphData.width / 2 + pan.x}, ${graphData.height / 2 + pan.y}) scale(${zoom}) translate(${-graphData.width / 2}, ${-graphData.height / 2})`}
        >
          {/* Constellation Edges */}
          {graphData.edges.map((e) => {
            const src = positionedMap.get(e.source);
            const tgt = positionedMap.get(e.target);
            if (!src || !tgt) return null;

            const isImpactEdge =
              hasImpact && impactHopMap.has(e.source) && impactHopMap.has(e.target);
            const isFocusEdge =
              !hasImpact && activeFocusId !== null && (e.source === activeFocusId || e.target === activeFocusId);

            const opacity = hasImpact
              ? isImpactEdge
                ? 0.85
                : 0.08
              : activeFocusId
                ? isFocusEdge
                  ? 0.78
                  : 0.14
                : e.relation === 'tagged'
                  ? 0.22
                  : 0.34;

            const stroke =
              isImpactEdge || isFocusEdge
                ? RELATION_COLOR[e.relation]
                : isDark
                  ? '#94A3B8'
                  : '#A8A29E';

            return (
              <line
                key={e.id}
                x1={src.x}
                y1={src.y}
                x2={tgt.x}
                y2={tgt.y}
                stroke={stroke}
                strokeWidth={isImpactEdge || isFocusEdge ? 2 : 1.1}
                strokeDasharray={e.relation === 'contradicts' || e.relation === 'tagged' ? '3 3' : undefined}
                opacity={opacity}
              />
            );
          })}

          {/* Constellation Nodes */}
          {graphData.nodes.map((baseNode) => {
            const n = positionedMap.get(baseNode.id) || baseNode;
            const r = Math.max(6.5, Math.min(16.5, 6.5 + n.degree * 1.45));
            const color = KIND_COLOR[n.kind];
            const isSelected =
              n.kind === 'topic' ? selectedTopic === n.label : selectedId === n.id;
            const hop = impactHopMap.get(n.id);
            const inImpact = hop !== undefined;
            const hasWarning = diagnosticNodeIds.has(n.id);

            const isHighlighted = hasImpact
              ? inImpact
              : activeFocusId
                ? neighborSet.has(n.id)
                : true;

            const nodeOpacity = isHighlighted ? 1 : 0.22;

            return (
              <g
                key={n.id}
                transform={`translate(${n.x}, ${n.y})`}
                opacity={nodeOpacity}
                className="cursor-pointer"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  setDraggingId(n.id);
                }}
                onPointerEnter={() => setHoveredId(n.id)}
                onPointerLeave={() => setHoveredId((curr) => (curr === n.id ? null : curr))}
                onClick={(e) => {
                  e.stopPropagation();
                  if (n.kind === 'topic') {
                    onSelectTopic(selectedTopic === n.label ? null : n.label);
                  } else {
                    onSelectTopic(null);
                    onSelectNode(n.id);
                  }
                }}
              >
                <title>{n.fullTitle}</title>

                {/* Outer Selection / Impact Halo */}
                {(isSelected || inImpact) && (
                  <circle
                    r={r + 5}
                    fill="none"
                    stroke={inImpact ? (hop === 0 ? '#F43F5E' : '#F59E0B') : color}
                    strokeWidth={2}
                    opacity={0.75}
                  />
                )}

                {/* Main Node Circle */}
                <circle
                  r={r}
                  fill={inImpact ? (hop === 0 ? '#F43F5E' : '#F59E0B') : color}
                  stroke={isDark ? '#141720' : '#FFFFFF'}
                  strokeWidth={2}
                />

                {/* Diagnostic Alert Dot */}
                {hasWarning && !inImpact && (
                  <circle cx={r * 0.72} cy={-r * 0.72} r={3.5} fill="#F43F5E" stroke="#FFFFFF" strokeWidth={1.2} />
                )}

                {/* Crisp Label Below Node */}
                <text
                  y={r + 14}
                  textAnchor="middle"
                  fill={isDark ? '#E2E8F0' : '#292524'}
                  fontSize={isSelected || n.degree >= 4 ? 11.5 : 10.5}
                  fontWeight={isSelected || n.degree >= 4 ? 600 : 500}
                  paintOrder="stroke"
                  stroke={isDark ? '#141720' : '#F6F5F1'}
                  strokeWidth={3.5}
                  strokeLinejoin="round"
                >
                  {n.kind === 'topic' ? `#${n.label}` : n.label}
                </text>

                {/* What-If Hop Pill */}
                {inImpact && (
                  <g transform={`translate(${r + 4}, ${-r - 4})`}>
                    <rect
                      width={28}
                      height={14}
                      rx={5}
                      fill={hop === 0 ? '#F43F5E' : '#F59E0B'}
                    />
                    <text
                      x={14}
                      y={10}
                      textAnchor="middle"
                      fill="#FFFFFF"
                      fontSize={8.5}
                      fontWeight={700}
                    >
                      {hop === 0 ? '기준' : `${hop}단계`}
                    </text>
                  </g>
                )}
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
};
