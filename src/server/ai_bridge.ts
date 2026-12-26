import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';
import type { ExtractionProposal, NodeType, Priority, RelationType } from '../core/types.js';

export function resolveLocalDbPath(): string {
  return process.env.KOTOHUB_DB_PATH?.trim() || join(homedir(), 'KotoHub', 'kotohub.sqlite');
}

const SQLITE_HEADER = Buffer.from('SQLite format 3\0', 'ascii');

export type LocalAIEngine = 'ollama' | 'agy' | 'codex' | 'claude';

export interface ProviderStatus {
  id: LocalAIEngine;
  label: string;
  available: boolean;
  detail: string;
  models?: string[];
}

function buildCliEnv(): NodeJS.ProcessEnv {
  const home = homedir();
  const extra = [
    join(home, '.gemini/antigravity/bin'),
    join(home, '.local/bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
  ];
  const current = process.env.PATH || '';
  return {
    ...process.env,
    PATH: `${extra.join(':')}${current ? `:${current}` : ''}`,
  };
}

function findBinary(name: string, env: NodeJS.ProcessEnv): string | null {
  const dirs = (env.PATH || '').split(':').filter(Boolean);
  for (const dir of dirs) {
    const candidate = join(dir, name);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export async function getLocalAIStatus(): Promise<{
  bridge: true;
  dbPath: string;
  dbExists: boolean;
  providers: ProviderStatus[];
}> {
  const env = buildCliEnv();
  const providers: ProviderStatus[] = [];

  // 1. Check Ollama HTTP API
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1200);
    const res = await fetch('http://127.0.0.1:11434/api/tags', { signal: ctrl.signal });
    clearTimeout(timer);
    if (res.ok) {
      const data = (await res.json()) as { models?: { name: string }[] };
      const models = (data.models || []).map((m) => m.name);
      providers.push({
        id: 'ollama',
        label: 'Ollama (로컬)',
        available: models.length > 0,
        detail: models.length > 0 ? `${models.length}개 모델 준비됨` : '서버 실행 중 (설치된 모델 없음)',
        models,
      });
    } else {
      providers.push({ id: 'ollama', label: 'Ollama (로컬)', available: false, detail: '연결 실패' });
    }
  } catch {
    const hasBin = Boolean(findBinary('ollama', env));
    providers.push({
      id: 'ollama',
      label: 'Ollama (로컬)',
      available: false,
      detail: hasBin ? '설치됨 (ollama serve 필요)' : '미설치',
    });
  }

  // 2. Check signed-in local CLIs (agy, codex, claude)
  const cliList: { id: Exclude<LocalAIEngine, 'ollama'>; label: string }[] = [
    { id: 'agy', label: 'Antigravity (agy CLI)' },
    { id: 'claude', label: 'Claude Code CLI' },
    { id: 'codex', label: 'Codex CLI' },
  ];

  for (const item of cliList) {
    const bin = findBinary(item.id, env);
    providers.push({
      id: item.id,
      label: item.label,
      available: Boolean(bin),
      detail: bin ? '로컬 CLI 감지됨' : '미설치',
    });
  }

  const dbPath = resolveLocalDbPath();
  return { bridge: true, dbPath, dbExists: existsSync(dbPath), providers };
}

function runCliProcess(
  binary: string,
  args: string[],
  stdinText: string,
  env: NodeJS.ProcessEnv,
  timeoutMs = 90_000,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const workdir = mkdtempSync(join(tmpdir(), 'kotohub-ai-'));
    const child = spawn(binary, args, { cwd: workdir, env, stdio: ['pipe', 'pipe', 'pipe'] });

    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error(`CLI timed out after ${timeoutMs / 1000}s`));
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf-8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf-8');
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      rmSync(workdir, { recursive: true, force: true });
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      rmSync(workdir, { recursive: true, force: true });
      if (code !== 0) {
        reject(new Error(stderr.trim() || stdout.trim() || `CLI exited with code ${code}`));
      } else {
        resolve(stdout.trim());
      }
    });

    child.stdin.write(stdinText);
    child.stdin.end();
  });
}

function extractAgyResponse(stdout: string): string {
  const lines = stdout.split(/\r?\n/).reverse();
  for (const line of lines) {
    try {
      const ev = JSON.parse(line) as { event?: string; result?: { status?: string; response?: string } };
      if (ev.event === 'result' && ev.result?.status === 'SUCCESS' && typeof ev.result.response === 'string') {
        return ev.result.response.trim();
      }
    } catch {
      // Ignore non-JSON log lines
    }
  }
  throw new Error('agy CLI 응답에서 결과 이벤트를 찾지 못했습니다.');
}

export async function generateWithLocalAI(
  engine: LocalAIEngine,
  prompt: string,
  model?: string,
): Promise<{ text: string; engine: LocalAIEngine; model: string; latencyMs: number }> {
  const t0 = performance.now();
  const env = buildCliEnv();

  if (engine === 'ollama') {
    const targetModel = model?.trim() || 'qwen2.5:7b';
    const res = await fetch('http://127.0.0.1:11434/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: targetModel,
        stream: false,
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    if (!res.ok) {
      throw new Error(`Ollama API error (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as { message?: { content?: string } };
    return {
      text: (data.message?.content || '').trim(),
      engine,
      model: targetModel,
      latencyMs: Math.round(performance.now() - t0),
    };
  }

  const binary = findBinary(engine, env);
  if (!binary) throw new Error(`'${engine}' CLI가 PATH에 없습니다.`);

  const modelArgs = model?.trim() ? ['--model', model.trim()] : [];
  let rawOut: string;

  if (engine === 'agy') {
    const payload = `${JSON.stringify({ event: 'user', message: { content: prompt } })}\n`;
    rawOut = await runCliProcess(
      binary,
      [
        '--sandbox',
        '--disable-slash-commands',
        '--input-format',
        'stream-json',
        '--output-format',
        'stream-json',
        ...modelArgs,
        '-p',
        '',
      ],
      payload,
      env,
    );
    return {
      text: extractAgyResponse(rawOut),
      engine,
      model: model?.trim() || 'agy-default',
      latencyMs: Math.round(performance.now() - t0),
    };
  }

  if (engine === 'codex') {
    rawOut = await runCliProcess(
      binary,
      ['exec', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '-s', 'read-only', ...modelArgs, '-'],
      prompt,
      env,
    );
    return {
      text: rawOut,
      engine,
      model: model?.trim() || 'codex-default',
      latencyMs: Math.round(performance.now() - t0),
    };
  }

  // claude
  rawOut = await runCliProcess(
    binary,
    [
      '-p',
      '--tools',
      '',
      '--no-session-persistence',
      '--disable-slash-commands',
      '--strict-mcp-config',
      '--effort',
      'low',
      ...modelArgs,
    ],
    prompt,
    env,
  );
  return {
    text: rawOut,
    engine,
    model: model?.trim() || 'claude-default',
    latencyMs: Math.round(performance.now() - t0),
  };
}

function parseJsonBlock(raw: string): Record<string, unknown> {
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  let candidate = fence ? fence[1] : raw;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start !== -1 && end > start) candidate = candidate.slice(start, end + 1);
  return JSON.parse(candidate) as Record<string, unknown>;
}

const VALID_TYPES = new Set<NodeType>(['signal', 'decision', 'issue', 'entity', 'outcome']);
const VALID_RELS = new Set<RelationType>(['supports', 'contradicts', 'spawns', 'blocks', 'depends_on', 'targets']);
const VALID_PRIO = new Set<Priority>(['urgent', 'high', 'medium', 'low']);

export async function extractProposalWithLocalAI(params: {
  engine: LocalAIEngine;
  model?: string;
  title: string;
  rawText: string;
  existingNodes: { id: string; type: string; title: string }[];
}): Promise<ExtractionProposal> {
  const existingSummary = params.existingNodes
    .slice(0, 20)
    .map((n) => `- ${n.id} (${n.type}): ${n.title}`)
    .join('\n');

  const prompt = `You are KotoHub's ontology organizer. Read the user's raw meeting note/memo and structure it into a clean JSON ontology proposal.
Return ONLY valid JSON with no extra prose.

Existing nodes in this workspace (link to them by ID if relevant):
${existingSummary || '(none)'}

Raw Note Title: ${params.title}
Raw Note Content:
${params.rawText}

JSON schema:
{
  "rationale": "1-sentence Korean summary of how this note was organized",
  "nodes": [
    {
      "tempId": "TMP-1",
      "type": "signal | decision | issue | entity | outcome",
      "title": "concise Korean/Japanese/English title",
      "body": "concise 1-2 line body",
      "status": "active | proposed | todo | in_progress",
      "priority": "urgent | high | medium | low",
      "tags": ["tag1"]
    }
  ],
  "edges": [
    {
      "sourceRef": "TMP-1 or existing ID like DEC-01",
      "targetRef": "TMP-2 or existing ID like OUT-01",
      "relation": "supports | contradicts | spawns | blocks | depends_on | targets",
      "note": "short Korean reason"
    }
  ]
}`;

  const out = await generateWithLocalAI(params.engine, prompt, params.model);
  const parsed = parseJsonBlock(out.text);

  const rawNodes = Array.isArray(parsed.nodes) ? parsed.nodes : [];
  const rawEdges = Array.isArray(parsed.edges) ? parsed.edges : [];

  const nodes = rawNodes
    .map((item, idx) => {
      const r = item as Record<string, unknown>;
      const type = VALID_TYPES.has(r.type as NodeType) ? (r.type as NodeType) : 'signal';
      const priority = VALID_PRIO.has(r.priority as Priority) ? (r.priority as Priority) : 'medium';
      return {
        tempId: String(r.tempId || `TMP-${idx + 1}`),
        type,
        title: String(r.title || '추출된 항목').trim(),
        body: String(r.body || '').trim(),
        status: String(r.status || (type === 'issue' ? 'todo' : type === 'decision' ? 'proposed' : 'active')),
        priority,
        tags: Array.isArray(r.tags) ? r.tags.map(String) : [params.engine],
      };
    })
    .filter((n) => n.title.length > 0);

  const edges = rawEdges
    .map((item) => {
      const r = item as Record<string, unknown>;
      const relation = VALID_RELS.has(r.relation as RelationType) ? (r.relation as RelationType) : 'supports';
      return {
        sourceRef: String(r.sourceRef || ''),
        targetRef: String(r.targetRef || ''),
        relation,
        note: String(r.note || ''),
      };
    })
    .filter((e) => e.sourceRef && e.targetRef);

  return {
    sourceTitle: params.title,
    extractor: params.engine,
    nodes,
    edges,
    rationale: String(
      parsed.rationale || `${params.engine} (${out.model}, ${out.latencyMs}ms)가 ${nodes.length}개 항목과 ${edges.length}개 연결을 정리했습니다.`,
    ),
  };
}

export async function askCompareWithLocalAI(params: {
  engine: LocalAIEngine;
  model?: string;
  query: string;
  flatContext: string;
  graphContext: string;
}): Promise<{
  engine: LocalAIEngine;
  model: string;
  flatAnswer: string;
  flatLatencyMs: number;
  graphAnswer: string;
  graphLatencyMs: number;
}> {
  const mkPrompt = (ctx: string) =>
    `당신은 사용자의 개인/팀 워크스페이스(KotoHub) AI 비서입니다.
아래에 제공된 컨텍스트만 근거로 사용하여 질문에 한국어로 핵심만 3~4문장으로 답하세요.
반드시 근거 ID(예: SIG-01, DEC-01, ISS-02, OUT-01)를 괄호로 표기하고, 컨텍스트에 없는 내용은 추측하지 말고 "제공된 자료에서 확인 불가"라고 명시하세요.

[질문]
${params.query}

[컨텍스트]
${ctx}`;

  const [flatRes, graphRes] = await Promise.all([
    generateWithLocalAI(params.engine, mkPrompt(params.flatContext), params.model),
    generateWithLocalAI(params.engine, mkPrompt(params.graphContext), params.model),
  ]);

  return {
    engine: params.engine,
    model: graphRes.model,
    flatAnswer: flatRes.text,
    flatLatencyMs: flatRes.latencyMs,
    graphAnswer: graphRes.text,
    graphLatencyMs: graphRes.latencyMs,
  };
}

async function readRawBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const raw = (await readRawBody(req)).toString('utf-8');
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function attachBridgeMiddleware(middlewares: {
  use: (fn: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void;
}) {
  middlewares.use((req, res, next) => {
    const url = req.url || '';
    if (!url.startsWith('/api/ai/') && url !== '/api/db') {
      next();
      return;
    }

    (async () => {
      try {
        if (url === '/api/db' && req.method === 'GET') {
          const dbPath = resolveLocalDbPath();
          if (!existsSync(dbPath)) {
            res.statusCode = 204;
            res.end();
            return;
          }
          const bytes = readFileSync(dbPath);
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/octet-stream');
          res.setHeader('Cache-Control', 'no-store');
          res.end(bytes);
          return;
        }
        if (url === '/api/db' && req.method === 'PUT') {
          const buf = await readRawBody(req);
          if (buf.byteLength < 100 || !buf.subarray(0, 16).equals(SQLITE_HEADER)) {
            sendJson(res, 400, { error: 'Invalid SQLite database payload' });
            return;
          }
          const dbPath = resolveLocalDbPath();
          mkdirSync(dirname(dbPath), { recursive: true });
          const tmpPath = `${dbPath}.tmp-${process.pid}-${Date.now()}`;
          writeFileSync(tmpPath, buf);
          renameSync(tmpPath, dbPath);
          sendJson(res, 200, { ok: true, dbPath, bytes: buf.byteLength });
          return;
        }
        if (url === '/api/ai/status' && req.method === 'GET') {
          sendJson(res, 200, await getLocalAIStatus());
          return;
        }
        if (url === '/api/ai/extract' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const proposal = await extractProposalWithLocalAI({
            engine: body.engine as LocalAIEngine,
            model: body.model ? String(body.model) : undefined,
            title: String(body.title || '회의록'),
            rawText: String(body.rawText || ''),
            existingNodes: Array.isArray(body.existingNodes)
              ? (body.existingNodes as { id: string; type: string; title: string }[])
              : [],
          });
          sendJson(res, 200, proposal);
          return;
        }
        if (url === '/api/ai/ask' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const result = await askCompareWithLocalAI({
            engine: body.engine as LocalAIEngine,
            model: body.model ? String(body.model) : undefined,
            query: String(body.query || ''),
            flatContext: String(body.flatContext || ''),
            graphContext: String(body.graphContext || ''),
          });
          sendJson(res, 200, result);
          return;
        }
        sendJson(res, 404, { error: 'Unknown AI bridge endpoint' });
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
      }
    })();
  });
}

export function kotoHubAiBridgePlugin(): Plugin {
  return {
    name: 'kotohub-local-ai-bridge',
    configureServer(server) {
      attachBridgeMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachBridgeMiddleware(server.middlewares);
    },
  };
}
