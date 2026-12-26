import React, { useMemo } from 'react';
import type { ImpactReport, NodeType, OntologyEdge, OntologyNode, RelationType } from '../core/types.js';

const TYPE_META: Record<
  NodeType,
  { labelKo: string; accent: string; laneBgLight: string; laneBgDark: string }
> = {
  signal: {
    labelKo: '메모 · 근거',
    accent: '#0284C7',
    laneBgLight: 'rgba(2,132,199,0.035)',
    laneBgDark: 'rgba(56,189,248,0.04)',
  },
  decision: {
    labelKo: '의사결정',
    accent: '#D97706',
    laneBgLight: 'rgba(217,119,6,0.04)',
    laneBgDark: 'rgba(245,158,11,0.045)',
  },
  issue: {
    labelKo: '할 일',
    accent: '#4F46E5',
    laneBgLight: 'rgba(79,70,229,0.035)',
    laneBgDark: 'rgba(129,140,248,0.045)',
  },
  entity: {
    labelKo: '대상 · 고객',
    accent: '#0D9488',
    laneBgLight: 'rgba(13,148,136,0.035)',
    laneBgDark: 'rgba(45,212,191,0.04)',
  },
  outcome: {
    labelKo: '목표 · 성과',
    accent: '#059669',
    laneBgLight: 'rgba(5,150,105,0.04)',
    laneBgDark: 'rgba(52,211,153,0.045)',
  },
};

const RELATION_META: Record<RelationType, { labelKo: string; color: string }> = {
  supports: { labelKo: '근거', color: '#10B981' },
  contradicts: { labelKo: '반박', color: '#F43F5E' },
  spawns: { labelKo: '파생', color: '#6366F1' },
  blocks: { labelKo: '차단', color: '#EF4444' },
  depends_on: { labelKo: '의존', color: '#F59E0B' },
  targets: { labelKo: '목표', color: '#0EA5E9' },
};

const STATUS_KO: Record<string, string> = {
  active: '활성',
  proposed: '검토 중',
  accepted: '확정',
  contested: '재검토',
  deprecated: '보류',
  backlog: '대기',
  todo: '할 일',
  in_progress: '진행 중',
  blocked: '막힘',
  done: '완료',
  at_risk: '주의',
  achieved: '달성',
};

interface Props {
  nodes: OntologyNode[];
  edges: OntologyEdge[];
  selectedId: string | null;
  impactReport: ImpactReport | null;
  diagnosticNodeIds: Set<string>;
  isDark: boolean;
  onSelect: (id: string) => void;
}

export const OntologyGraph: React.FC<Props> = ({
  nodes,
  edges,
  selectedId,
  impactReport,
  diagnosticNodeIds,
  isDark,
  onSelect,
}) => {
  const layout = useMemo(() => {
    const colOrder: NodeType[] = ['signal', 'decision', 'issue', 'entity', 'outcome'];
    const colWidth = 236;
    const nodeW = 196;
    const nodeH = 74;
    const rowGap = 20;
    const padX = 24;
    const padY = 60;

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
    const height = Math.max(440, padY + maxRows * (nodeH + rowGap) + 30);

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
    <div
      className={`relative h-full w-full overflow-auto rounded-2xl border transition-colors ${
        isDark ? 'border-white/10 bg-[#141720]' : 'border-[#E7E4DC] bg-[#FCFBF8]'
      }`}
    >
      <svg
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        className="block h-auto w-full select-none"
      >
        <defs>
          <filter id="card-shadow" x="-10%" y="-10%" width="120%" height="130%">
            <feDropShadow dx="0" dy="2" stdDeviation="3" floodColor="#1C1917" floodOpacity={isDark ? '0.35' : '0.07'} />
          </filter>
          {(Object.keys(RELATION_META) as RelationType[]).map((rel) => (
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
              <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill={RELATION_META[rel].color} />
            </marker>
          ))}
        </defs>

        {/* Soft Swimlane Columns */}
        {layout.colOrder.map((type, idx) => {
          const x = layout.padX + idx * layout.colWidth;
          const meta = TYPE_META[type];
          const count = nodes.filter((n) => n.type === type).length;
          return (
            <g key={type}>
              <rect
                x={x - 10}
                y={12}
                width={layout.nodeW + 20}
                height={layout.height - 24}
                rx={16}
                fill={isDark ? meta.laneBgDark : meta.laneBgLight}
              />
              <circle cx={x + 6} cy={34} r={4.5} fill={meta.accent} />
              <text
                x={x + 17}
                y={38}
                fill={isDark ? '#CBD5E1' : '#44403C'}
                fontSize={12}
                fontWeight={600}
              >
                {meta.labelKo}
              </text>
              <text
                x={x + layout.nodeW - 2}
                y={38}
                textAnchor="end"
                fill={isDark ? '#64748B' : '#A8A29E'}
                fontSize={11}
                fontWeight={500}
              >
                {count}
              </text>
            </g>
          );
        })}

        {/* Smooth Relation Edges */}
        {edges.map((e) => {
          const src = layout.positions.get(e.sourceId);
          const tgt = layout.positions.get(e.targetId);
          if (!src || !tgt) return null;

          const sameCol = Math.abs(src.x - tgt.x) < 10;
          const x1 = src.x + layout.nodeW;
          const y1 = src.y + layout.nodeH / 2;
          const x2 = sameCol ? tgt.x + layout.nodeW : tgt.x;
          const y2 = tgt.y + layout.nodeH / 2;

          let d: string;
          let labelX: number;
          let labelY: number;

          if (sameCol) {
            const bulge = x1 + 36;
            d = `M ${x1} ${y1} C ${bulge} ${y1}, ${bulge} ${y2}, ${x2} ${y2}`;
            labelX = bulge - 6;
            labelY = (y1 + y2) / 2;
          } else {
            const dx = Math.max(38, Math.abs(x2 - x1) * 0.44);
            d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
            labelX = (x1 + x2) / 2;
            labelY = (y1 + y2) / 2 - 4;
          }

          const isHighlighted = hasImpact
            ? impactEdgeSet.has(`${e.sourceId}->${e.targetId}`)
            : selectedId === e.sourceId || selectedId === e.targetId;
          const opacity = hasImpact ? (isHighlighted ? 0.95 : 0.14) : isHighlighted ? 0.95 : 0.35;
          const relMeta = RELATION_META[e.relation];
          const isDashed = e.relation === 'contradicts' || e.relation === 'depends_on';

          return (
            <g key={e.id} opacity={opacity}>
              <path
                d={d}
                fill="none"
                stroke={relMeta.color}
                strokeWidth={isHighlighted ? 2.4 : 1.5}
                strokeDasharray={isDashed ? '5 4' : undefined}
                markerEnd={`url(#arrow-${e.relation})`}
              />
              {isHighlighted && (
                <g>
                  <rect
                    x={labelX - 22}
                    y={labelY - 9}
                    width={44}
                    height={17}
                    rx={8}
                    fill={isDark ? '#181B24' : '#FFFFFF'}
                    stroke={relMeta.color}
                    strokeWidth={1}
                  />
                  <text
                    x={labelX}
                    y={labelY + 3}
                    textAnchor="middle"
                    fill={relMeta.color}
                    fontSize={9.5}
                    fontWeight={600}
                  >
                    {relMeta.labelKo}
                  </text>
                </g>
              )}
            </g>
          );
        })}

        {/* Warm Rounded Cards */}
        {nodes.map((n) => {
          const pos = layout.positions.get(n.id);
          if (!pos) return null;
          const meta = TYPE_META[n.type];
          const isSelected = n.id === selectedId;
          const hop = impactHopMap.get(n.id);
          const inImpact = hop !== undefined;
          const hasWarning = diagnosticNodeIds.has(n.id);
          const dimmed = hasImpact && !inImpact;

          const cardBg = isDark
            ? isSelected
              ? '#222736'
              : '#1B1F2B'
            : isSelected
              ? '#FFFFFF'
              : '#FFFFFF';

          const strokeColor = inImpact
            ? hop === 0
              ? '#F43F5E'
              : '#F59E0B'
            : isSelected
              ? meta.accent
              : hasWarning
                ? 'rgba(244,63,94,0.5)'
                : isDark
                  ? 'rgba(255,255,255,0.1)'
                  : '#E7E4DC';

          return (
            <g
              key={n.id}
              transform={`translate(${pos.x}, ${pos.y})`}
              onClick={() => onSelect(n.id)}
              className="cursor-pointer transition-opacity"
              opacity={dimmed ? 0.25 : 1}
              filter="url(#card-shadow)"
            >
              <rect
                width={layout.nodeW}
                height={layout.nodeH}
                rx={12}
                fill={cardBg}
                stroke={strokeColor}
                strokeWidth={isSelected || inImpact ? 2 : 1}
              />
              <rect x={0} y={10} width={4} height={layout.nodeH - 20} rx={2} fill={meta.accent} />

              <text
                x={14}
                y={21}
                fill={meta.accent}
                fontSize={10}
                fontWeight={600}
                className="font-mono"
              >
                {n.id}
              </text>
              <text
                x={layout.nodeW - 12}
                y={21}
                textAnchor="end"
                fill={isDark ? '#94A3B8' : '#78716C'}
                fontSize={10}
              >
                {STATUS_KO[n.status] || n.status}
              </text>

              <text
                x={14}
                y={42}
                fill={isDark ? '#F1F5F9' : '#1C1917'}
                fontSize={12}
                fontWeight={600}
              >
                {n.title.length > 17 ? `${n.title.slice(0, 16)}…` : n.title}
              </text>

              <text x={14} y={60} fill={isDark ? '#64748B' : '#A8A29E'} fontSize={10}>
                {n.tags.slice(0, 2).map((t) => `#${t}`).join(' ')}
              </text>

              {hasWarning && !inImpact && (
                <circle cx={layout.nodeW - 12} cy={56} r={4.5} fill="#F43F5E" />
              )}

              {inImpact && (
                <g transform={`translate(${layout.nodeW - 44}, ${46})`}>
                  <rect
                    width={34}
                    height={18}
                    rx={6}
                    fill={hop === 0 ? '#F43F5E' : '#F59E0B'}
                  />
                  <text
                    x={17}
                    y={12}
                    textAnchor="middle"
                    fill="#FFFFFF"
                    fontSize={9.5}
                    fontWeight={700}
                  >
                    {hop === 0 ? '기준' : `${hop}단계`}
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
