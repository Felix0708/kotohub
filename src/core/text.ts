import type { RelationType } from './types.js';

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were', 'has', 'have',
  'what', 'which', 'when', 'where', 'how', 'why', 'who', 'into', 'over', 'about', 'can',
  '있는', '하는', '되는', '대한', '무엇', '어떤', '어떻게', '에서', '으로', '에게', '까지',
  '그리고', '또는', '관련', '기준', '현재', '경우', '위한', '통해', '하는지', '무엇인가',
]);

// Lightweight multilingual concept anchors so semantic vector retrieval works
// across Korean, Japanese, and English without requiring paid external embedding APIs.
// ponytail: deterministic concept+ngram vectors; swap in Ollama nomic-embed-text when live embedding server is preferred.
const CONCEPT_GROUPS: string[][] = [
  ['decision', 'decide', '의사결정', '결정', '판단', '가설', 'hypothesis', 'adr', '意思決定', '方針'],
  ['issue', 'task', 'ticket', '이슈', '태스크', '작업', '할일', '티켓', 'sprint', 'blocker', '블로킹', '課題'],
  ['signal', 'voc', 'feedback', 'interview', 'meeting', '회의록', '인터뷰', '피드백', '요구사항', '리서치', '顧客', 'ヒアリング'],
  ['outcome', 'kpi', 'metric', 'revenue', 'arr', 'sla', '전환율', '지표', '성과', '매출', '리텐션', '계약', '成果'],
  ['japan', 'jp', '일본', '도쿄', '日本', '東京', '일본어', '엔터프라이즈', 'crossborder', '한일'],
  ['security', 'pii', 'privacy', 'compliance', '보안', '개인정보', '권한', '규정', '암호화', 'audit', '감사', 'セキュリティ'],
  ['latency', 'performance', 'speed', 'p95', '지연', '속도', '성능', '최적화', 'timeout', '타임아웃'],
  ['rag', 'search', 'vector', 'graph', 'ontology', '검색', '벡터', '온톨로지', '그래프', 'opensearch', 'milvus', 'hybrid'],
  ['contract', 'partner', 'deal', 'poc', '제휴', '파트너', '고객사', '구축', '도입', '영업', '계약', '契約'],
  ['pricing', 'cost', 'budget', 'token', '비용', '예산', '단가', '토큰', '요금', '절감'],
  ['onboarding', 'ux', 'activation', 'churn', '온보딩', '이탈', '활성화', '사용성', '만족도', 'nps'],
  ['incident', 'outage', 'error', 'bug', 'retry', '장애', '오류', '실패', '복구', '알림', '모니터링'],
  ['contradict', 'risk', 'conflict', '반박', '충돌', '리스크', '위험', '우려', '지연됨', '차단'],
  ['datahub', 'lineage', 'pipeline', 'nifi', 'sync', '계보', '파이프라인', '동기화', '수집', '인덱싱'],
  ['agent', 'llm', 'mcp', 'hitl', 'eval', '에이전트', '모델', '평가', '승인', '워크플로우'],
  ['mobile', 'web', 'api', 'integration', '연동', '연계', '플러그인', '인터페이스', 'webhook'],
];

const HASH_DIM = 96;
const TOTAL_DIM = CONCEPT_GROUPS.length + HASH_DIM;

function fnv1a(str: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function tokenizeMultilingual(text: string): string[] {
  const normalized = text.toLowerCase().replace(/[^\p{L}\p{N}_-]+/gu, ' ').trim();
  if (!normalized) return [];
  const rawWords = normalized.split(/\s+/).filter(Boolean);
  const tokens: string[] = [];

  for (const w of rawWords) {
    if (w.length < 2 || STOPWORDS.has(w)) continue;
    tokens.push(w);
    // Add CJK / Hangul bigrams so compound Korean/Japanese terms match reliably in SQLite FTS5
    if (/[\uAC00-\uD7A3\u3040-\u30FF\u4E00-\u9FFF]/.test(w) && w.length >= 3) {
      for (let i = 0; i < w.length - 1; i++) {
        tokens.push(w.slice(i, i + 2));
      }
    }
  }
  return tokens;
}

export function toFtsTokens(text: string): string {
  return Array.from(new Set(tokenizeMultilingual(text))).join(' ');
}

export function embedText(text: string): number[] {
  const vec = new Float64Array(TOTAL_DIM);
  const lower = text.toLowerCase();
  const tokens = tokenizeMultilingual(text);

  for (let c = 0; c < CONCEPT_GROUPS.length; c++) {
    let hits = 0;
    for (const kw of CONCEPT_GROUPS[c]) {
      if (lower.includes(kw)) hits += 1;
    }
    if (hits > 0) {
      vec[c] = 1.6 * Math.log1p(hits);
    }
  }

  for (const tok of tokens) {
    const h = fnv1a(tok);
    const idx = CONCEPT_GROUPS.length + (h % HASH_DIM);
    const sign = (h & 1) === 0 ? 1 : -1;
    vec[idx] += sign * 0.85;
  }

  let norm = 0;
  for (let i = 0; i < TOTAL_DIM; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm) || 1;

  const out: number[] = new Array(TOTAL_DIM);
  for (let i = 0; i < TOTAL_DIM; i++) {
    out[i] = Math.round((vec[i] / norm) * 10000) / 10000;
  }
  return out;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  for (let i = 0; i < len; i++) dot += a[i] * b[i];
  return dot;
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  // Approximate BPE tokens across KR/JP/EN text
  const cjkCount = (text.match(/[\uAC00-\uD7A3\u3040-\u30FF\u4E00-\u9FFF]/g) || []).length;
  const asciiCount = text.length - cjkCount;
  return Math.max(1, Math.ceil(cjkCount * 0.7 + asciiCount / 4));
}

export interface ParsedWikiLink {
  raw: string;
  relation: RelationType | null;
  target: string; // node ID or exact title
  alias?: string;
}

const VALID_RELATIONS = new Set<RelationType>([
  'supports',
  'contradicts',
  'spawns',
  'blocks',
  'depends_on',
  'targets',
]);

/**
 * Parses Obsidian-style wiki links:
 *   [[DEC-01]]
 *   [[supports:DEC-01]]
 *   [[contradicts:Enterprise SSO Decision|SSO 결정]]
 */
export function parseWikiLinks(markdown: string): ParsedWikiLink[] {
  const results: ParsedWikiLink[] = [];
  const regex = /\[\[([^\[\]]+)\]\]/g;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(markdown)) !== null) {
    const inner = match[1].trim();
    if (!inner) continue;

    const [left, alias] = inner.split('|').map((s) => s.trim());
    let relation: RelationType | null = null;
    let target = left;

    const colonIdx = left.indexOf(':');
    if (colonIdx > 0) {
      const maybeRel = left.slice(0, colonIdx).trim().toLowerCase() as RelationType;
      if (VALID_RELATIONS.has(maybeRel)) {
        relation = maybeRel;
        target = left.slice(colonIdx + 1).trim();
      }
    }

    if (target) {
      results.push({ raw: match[0], relation, target, alias });
    }
  }
  return results;
}

export interface ParsedQuickCapture {
  type: 'signal' | 'decision' | 'issue' | 'entity' | 'outcome';
  title: string;
  priority: 'urgent' | 'high' | 'medium' | 'low';
  tags: string[];
  mentions: string[];
}

const CAPTURE_PREFIXES: { regex: RegExp; type: ParsedQuickCapture['type'] }[] = [
  { regex: /^(?:할\s*일|이슈|작업|todo|task|issue)\s*[:：]\s*/i, type: 'issue' },
  { regex: /^(?:결정|의사결정|가설|방침|dec|decision)\s*[:：]\s*/i, type: 'decision' },
  { regex: /^(?:목표|성과|지표|kpi|out|outcome)\s*[:：]\s*/i, type: 'outcome' },
  { regex: /^(?:대상|기업|고객|거래처|시스템|ent|entity)\s*[:：]\s*/i, type: 'entity' },
  { regex: /^(?:메모|노트|sig|signal|note)\s*[:：]\s*/i, type: 'signal' },
];

/**
 * Parses a single-line quick capture string such as:
 *   "할일: 면접 질문 정리 @토스 #면접 !긴급"
 */
export function parseQuickCapture(rawInput: string): ParsedQuickCapture {
  let text = rawInput.trim();
  let type: ParsedQuickCapture['type'] = 'signal';
  let priority: ParsedQuickCapture['priority'] = 'medium';

  for (const p of CAPTURE_PREFIXES) {
    if (p.regex.test(text)) {
      type = p.type;
      text = text.replace(p.regex, '').trim();
      break;
    }
  }

  // Extract !priority tokens
  const prioRegex = /(?:^|\s)!(긴급|urgent|p0|높음|high|p1|보통|medium|낮음|low)(?=\s|$)/gi;
  text = text.replace(prioRegex, (_, pToken: string) => {
    const low = pToken.toLowerCase();
    if (low === '긴급' || low === 'urgent' || low === 'p0') priority = 'urgent';
    else if (low === '높음' || low === 'high' || low === 'p1') priority = 'high';
    else if (low === '낮음' || low === 'low') priority = 'low';
    else priority = 'medium';
    return ' ';
  });

  // Extract #tags
  const tags: string[] = [];
  const tagRegex = /(?:^|\s)#([\p{L}\p{N}_-]+)/gu;
  text = text.replace(tagRegex, (_, tag: string) => {
    if (tag && !tags.includes(tag)) tags.push(tag);
    return ' ';
  });

  // Extract @mentions
  const mentions: string[] = [];
  const mentionRegex = /(?:^|\s)@([\p{L}\p{N}_.-]+)/gu;
  text = text.replace(mentionRegex, (_, mention: string) => {
    if (mention && !mentions.includes(mention)) mentions.push(mention);
    return ' ';
  });

  const cleanTitle = text.replace(/\s+/g, ' ').trim() || rawInput.trim();
  return { type, title: cleanTitle, priority, tags, mentions };
}
