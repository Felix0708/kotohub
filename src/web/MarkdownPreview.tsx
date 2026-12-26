import React from 'react';
import type { OntologyNode } from '../core/types.js';

interface Props {
  markdown: string;
  nodes: OntologyNode[];
  onNavigateNode: (id: string) => void;
  onToggleCheckbox: (lineIndex: number) => void;
}

function renderInline(
  text: string,
  nodes: OntologyNode[],
  onNavigateNode: (id: string) => void,
): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  // Matches [[wikilink]], **bold**, or `code`
  const tokenRegex = /(\[\[[^\[\]]+\]\]|\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      parts.push(text.slice(lastIdx, match.index));
    }
    const raw = match[0];
    if (raw.startsWith('[[') && raw.endsWith(']]')) {
      const inner = raw.slice(2, -2).trim();
      const [left, alias] = inner.split('|').map((s) => s.trim());
      const colonIdx = left.indexOf(':');
      const target = colonIdx > 0 ? left.slice(colonIdx + 1).trim() : left;
      const found = nodes.find(
        (n) => n.id.toLowerCase() === target.toLowerCase() || n.title.toLowerCase() === target.toLowerCase(),
      );
      parts.push(
        <button
          key={`wl-${key++}`}
          type="button"
          onClick={() => found && onNavigateNode(found.id)}
          className={`mx-0.5 inline-flex items-center rounded-md px-1.5 py-0.5 font-mono text-[12px] font-medium transition ${
            found
              ? 'bg-indigo-500/15 text-indigo-700 hover:bg-indigo-500/25 dark:text-indigo-300'
              : 'bg-stone-500/10 text-stone-500 line-through'
          }`}
          title={found ? `${found.id} · ${found.title}` : '존재하지 않는 링크'}
        >
          {alias || (found ? `${found.id} ${found.title.slice(0, 18)}` : inner)}
        </button>,
      );
    } else if (raw.startsWith('**') && raw.endsWith('**')) {
      parts.push(
        <strong key={`b-${key++}`} className="font-semibold">
          {raw.slice(2, -2)}
        </strong>,
      );
    } else if (raw.startsWith('`') && raw.endsWith('`')) {
      parts.push(
        <code
          key={`c-${key++}`}
          className="rounded bg-black/5 px-1.5 py-0.5 font-mono text-[12px] dark:bg-white/10"
        >
          {raw.slice(1, -1)}
        </code>,
      );
    }
    lastIdx = match.index + raw.length;
  }

  if (lastIdx < text.length) {
    parts.push(text.slice(lastIdx));
  }
  return parts;
}

export const MarkdownPreview: React.FC<Props> = ({
  markdown,
  nodes,
  onNavigateNode,
  onToggleCheckbox,
}) => {
  const lines = markdown.split(/\r?\n/);

  if (!markdown.trim()) {
    return <p className="text-sm text-stone-400">내용이 아직 비어 있어요. 편집 모드에서 자유롭게 작성해 보세요.</p>;
  }

  return (
    <div className="space-y-2 text-[14px] leading-7">
      {lines.map((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={idx} className="h-2" />;

        if (trimmed.startsWith('### ')) {
          return (
            <h3 key={idx} className="pt-2 text-base font-bold">
              {renderInline(trimmed.slice(4), nodes, onNavigateNode)}
            </h3>
          );
        }
        if (trimmed.startsWith('## ')) {
          return (
            <h2 key={idx} className="pt-2 text-lg font-bold">
              {renderInline(trimmed.slice(3), nodes, onNavigateNode)}
            </h2>
          );
        }
        if (trimmed.startsWith('# ')) {
          return (
            <h1 key={idx} className="pt-2 text-xl font-bold">
              {renderInline(trimmed.slice(2), nodes, onNavigateNode)}
            </h1>
          );
        }

        const cbMatch = trimmed.match(/^[-*]\s+\[([ xX])\]\s+(.*)$/);
        if (cbMatch) {
          const checked = cbMatch[1].toLowerCase() === 'x';
          return (
            <label key={idx} className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                checked={checked}
                onChange={() => onToggleCheckbox(idx)}
                className="mt-1.5 h-4 w-4 rounded border-stone-300 accent-indigo-600"
              />
              <span className={checked ? 'line-through opacity-60' : ''}>
                {renderInline(cbMatch[2], nodes, onNavigateNode)}
              </span>
            </label>
          );
        }

        const bulletMatch = trimmed.match(/^[-*•]\s+(.*)$/);
        if (bulletMatch) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="mt-2.5 h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-500/70" />
              <span>{renderInline(bulletMatch[1], nodes, onNavigateNode)}</span>
            </div>
          );
        }

        return <p key={idx}>{renderInline(line, nodes, onNavigateNode)}</p>;
      })}
    </div>
  );
};
