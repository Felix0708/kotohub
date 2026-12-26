import React, { useMemo } from 'react';
import type { ImpactReport, NodeType, OntologyEdge, OntologyNode, RelationType } from '../core/types.js';

const TYPE_META: Record<NodeType, { label: string; color: string; bg: string; col: number }> = {
  signal: { label: 'Signal', color: '#38BDF8', bg: 'rgba(56,189,248,0.12)', col: 0 },
  decision: { label: 'Decision', color: '#F59E0B', bg: 'rgba(245,158,11,0.12)', col: 1 },
  issue: { label: 'Issue', color: '#818CF8', bg: 'rgba(129,140,248,0.12)', col: 2 },
  entity: { label: 'Entity', color: '#2DD4BF', bg: 'rgba(45,212,191,0.12)', col: 3 },
  outcome: { label: 'Outcome', color: '#34D399', bg: 'rgba(52,211,153,0.12)', col: 4 },
};

const RELATION_COLOR: Record<RelationType, string> = {
  supports: '#34D399',
  contradicts: '#F43F5E',
  spawns: '#818CF8',
  blocks: '#EF4444',
  depends_on: '#F59E0B',
  targets: '#38BDF8',
};

interface Props {
  nodes: OntologyNode[];
  edges: OntologyEdge[];
  selectedId: string | null;
  impactReport: ImpactReport | null;
  diagnosticNodeIds: Set<string>;
  onSelect: (id: string) => void;
}

export const OntologyGraph: React.FC<Props> = ({
  nodes,
  edges,
  selectedId,
  impactReport,
  diagnosticNodeIds,
  onSelect,
}) => {
  const layout = useMemo(() => {
    const colOrder: NodeType[] = ['signal', 'decision', 'issue', 'entity', 'outcome'];
    const colWidth = 236;
    const nodeW = 192;
    const nodeH = 66;
    const rowGap = 22;
    const padX = 26;
    const padY = 58;

    const positions = new Map<string, { x: number; y: number }>();
    let maxRows = 1;

    colOrder.forEach((type, colIdx) => {
      const colNodes = nodes
        .filter((n) => n.type === type)
        .sort((a, b) => a.id.localeCompare(b.id));
      maxRows = Math.max(maxRows, colNodes.length);
      colNodes.forEach((n, rowIdx) => {
        positions.set(n.id, {
          x: padX + colIdx * colWidth,
          y: padY + rowIdx * (nodeH + rowGap),
        });
      });
    });

    const width = padX * 2 + colOrder.length * colWidth - (colWidth - nodeW);
    const height = Math.max(420, padY + maxRows * (nodeH + rowGap) + 32);

    return { positions, width, height, nodeW, nodeH, colWidth, padX, colOrder };
  }, [nodes]);

  const impactHopMap = useMemo(() => {
    const map = new Map<string, number>();
    if (!impactReport) return map;
    map.set(impactReport.root.id, 0);
    for (const h of impactReport.hits) map.set(h.node.id, h.hop);
    return map;
  }, [impactReport]);

  const impactEdgeSet = useMemo(() => {
    const set = new Set<string>();
    if (!impactReport) return set;
    for (const h of impactReport.hits) {
      for (let i = 0; i < h.pathIds.length - 1; i++) {
        set.add(`${h.pathIds[i]}->${h.pathIds[i + 1]}`);
        set.add(`${h.pathIds[i + 1]}->${h.pathIds[i]}`);
      }
    }
    return set;
  }, [impactReport]);

  const hasImpact = impactReport !== null;

  return (
    <div className="relative h-full w-full overflow-auto rounded-lg border border-white/10 bg-[#0E1117]">
      <svg
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        className="block h-auto w-full min-w-[820px] select-none"
      >
        <defs>
          {(Object.keys(RELATION_COLOR) as RelationType[]).map((rel) => (
            <marker
              key={rel}
              id={`arrow-${rel}`}
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill={RELATION_COLOR[rel]} />
            </marker>
          ))}
        </defs>

        {/* Causal Swimlane Headers */}
        {layout.colOrder.map((type, idx) => {
          const x = layout.padX + idx * layout.colWidth;
          const meta = TYPE_META[type];
          const count = nodes.filter((n) => n.type === type).length;
          return (
            <g key={type}>
              <rect
                x={x - 8}
                y={12}
                width={layout.nodeW + 16}
                height={layout.height - 24}
                rx={10}
                fill="rgba(255,255,255,0.015)"
                stroke="rgba(255,255,255,0.045)"
                strokeDasharray="3 4"
              />
              <circle cx={x + 6} cy={30} r={4} fill={meta.color} />
              <text
                x={x + 16}
                y={34}
                fill="#A3ACC2"
                fontSize={11}
                fontWeight={600}
                letterSpacing="0.06em"
              >
                {meta.label.toUpperCase()} ({count})
              </text>
            </g>
          );
        })}

        {/* Typed Ontology Edges */}
        {edges.map((e) => {
          const src = layout.positions.get(e.sourceId);
          const tgt = layout.positions.get(e.targetId);
          if (!src || !tgt) return null;

          const sameCol = Math.abs(src.x - tgt.x) < 10;
          const x1 = sameCol ? src.x + layout.nodeW : src.x + layout.nodeW;
          const y1 = src.y + layout.nodeH / 2;
          const x2 = sameCol ? tgt.x + layout.nodeW : tgt.x;
          const y2 = tgt.y + layout.nodeH / 2;

          let d: string;
          let labelX: number;
          let labelY: number;

          if (sameCol) {
            const bulge = x1 + 38;
            d = `M ${x1} ${y1} C ${bulge} ${y1}, ${bulge} ${y2}, ${x2} ${y2}`;
            labelX = bulge - 6;
            labelY = (y1 + y2) / 2;
          } else {
            const dx = Math.max(40, Math.abs(x2 - x1) * 0.45);
            d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
            labelX = (x1 + x2) / 2;
            labelY = (y1 + y2) / 2 - 4;
          }

          const isHighlighted = hasImpact
            ? impactEdgeSet.has(`${e.sourceId}->${e.targetId}`)
            : selectedId === e.sourceId || selectedId === e.targetId;
          const opacity = hasImpact ? (isHighlighted ? 0.95 : 0.14) : isHighlighted ? 0.95 : 0.38;
          const strokeColor = RELATION_COLOR[e.relation];
          const isDashed = e.relation === 'contradicts' || e.relation === 'depends_on';

          return (
            <g key={e.id} opacity={opacity}>
              <path
                d={d}
                fill="none"
                stroke={strokeColor}
                strokeWidth={isHighlighted ? 2.2 : 1.4}
                strokeDasharray={isDashed ? '5 4' : undefined}
                markerEnd={`url(#arrow-${e.relation})`}
              />
              {isHighlighted && (
                <g>
                  <rect
                    x={labelX - 30}
                    y={labelY - 8}
                    width={60}
                    height={15}
                    rx={4}
                    fill="#0B0D11"
                    stroke={strokeColor}
                    strokeWidth={0.8}
                  />
                  <text
                    x={labelX}
                    y={labelY + 2}
                    textAnchor="middle"
                    fill={strokeColor}
                    fontSize={9}
                    fontWeight={600}
                  >
                    {e.relation}
                  </text>
                </g>
              )}
            </g>
          );
        })}

        {/* Ontology Nodes */}
        {nodes.map((n) => {
          const pos = layout.positions.get(n.id);
          if (!pos) return null;
          const meta = TYPE_META[n.type];
          const isSelected = n.id === selectedId;
          const hop = impactHopMap.get(n.id);
          const inImpact = hop !== undefined;
          const hasWarning = diagnosticNodeIds.has(n.id);
          const dimmed = hasImpact && !inImpact;

          const borderColor = inImpact
            ? hop === 0
              ? '#F43F5E'
              : '#F59E0B'
            : isSelected
              ? meta.color
              : hasWarning
                ? 'rgba(244,63,94,0.55)'
                : 'rgba(255,255,255,0.12)';

          return (
            <g
              key={n.id}
              transform={`translate(${pos.x}, ${pos.y})`}
              onClick={() => onSelect(n.id)}
              className="cursor-pointer transition-opacity"
              opacity={dimmed ? 0.25 : 1}
            >
              <rect
                width={layout.nodeW}
                height={layout.nodeH}
                rx={8}
                fill={isSelected ? '#1A202E' : '#131720'}
                stroke={borderColor}
                strokeWidth={isSelected || inImpact ? 2 : 1}
              />
              <rect
                x={0}
                y={0}
                width={3.5}
                height={layout.nodeH}
                rx={2}
                fill={meta.color}
              />

              {/* Top metadata row */}
              <text
                x={11}
                y={18}
                fill={meta.color}
                fontSize={10}
                fontWeight={600}
                className="font-mono"
              >
                {n.id}
              </text>
              <text
                x={layout.nodeW - 10}
                y={18}
                textAnchor="end"
                fill="#7D879C"
                fontSize={9.5}
              >
                {n.status}
              </text>

              {/* Title (truncated cleanly) */}
              <text x={11} y={37} fill="#E6E9F0" fontSize={11.5} fontWeight={500}>
                {n.title.length > 20 ? `${n.title.slice(0, 19)}…` : n.title}
              </text>
              <text x={11} y={54} fill="#7D879C" fontSize={9.5}>
                {n.priority.toUpperCase()} · conf {n.confidence}%
              </text>

              {/* Diagnostic Dot */}
              {hasWarning && !inImpact && (
                <circle cx={layout.nodeW - 10} cy={51} r={4} fill="#F43F5E" />
              )}

              {/* What-If Hop Badge */}
              {inImpact && (
                <g transform={`translate(${layout.nodeW - 34}, ${41})`}>
                  <rect
                    width={26}
                    height={16}
                    rx={4}
                    fill={hop === 0 ? '#F43F5E' : '#F59E0B'}
                  />
                  <text
                    x={13}
                    y={11}
                    textAnchor="middle"
                    fill="#0B0D11"
                    fontSize={9}
                    fontWeight={700}
                    className="font-mono"
                  >
                    {hop === 0 ? 'ROOT' : `H${hop}`}
                  </text>
                </g>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
};
