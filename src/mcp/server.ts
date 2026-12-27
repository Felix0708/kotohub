import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { KotoHubDB } from '../core/db.js';
import { seedAllPresets } from '../core/presets.js';
import type { ExtractionProposal } from '../core/types.js';

const inMemory = process.env.KOTOHUB_IN_MEMORY === '1';
const dbPath = inMemory
  ? ''
  : process.env.KOTOHUB_DB_PATH?.trim() || join(homedir(), 'KotoHub', 'kotohub.sqlite');

function persist(db: KotoHubDB): void {
  if (!dbPath) return;
  mkdirSync(dirname(dbPath), { recursive: true });
  const tmpPath = `${dbPath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmpPath, db.exportBytes());
  renameSync(tmpPath, dbPath);
}

async function initDb(): Promise<KotoHubDB> {
  const initialBytes = dbPath && existsSync(dbPath) ? new Uint8Array(readFileSync(dbPath)) : undefined;
  const db = await KotoHubDB.open(initialBytes);
  if (db.listWorkspaces().length === 0) {
    seedAllPresets(db);
    persist(db);
  }
  return db;
}

async function main() {
  const db = await initDb();

  const server = new McpServer({
    name: 'kotohub-ontology-mcp',
    version: '1.0.0',
  });

  server.registerTool(
    'kotohub_search',
    {
      description:
        'Run KotoHub Ontology GraphRAG search (Hybrid BM25+Vector seeds + SQL WITH RECURSIVE multi-hop expansion) and compare with Flat Hybrid search.',
      inputSchema: {
        workspace_id: z.string().default('po-pm'),
        query: z.string().min(1),
        k_flat: z.number().int().min(1).max(10).default(4),
      },
    },
    async ({ workspace_id, query, k_flat }) => {
      const cmp = db.compareRetrieval(workspace_id, query, k_flat);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                query: cmp.query,
                flatHitIds: cmp.flat.hits.map((h) => h.node.id),
                graphHitIds: cmp.graph.hits.map((h) => h.node.id),
                newlySurfacedByGraph: cmp.newlySurfacedIds,
                causalPaths: cmp.graph.causalPaths,
                estimatedTokens: {
                  flat: cmp.flat.estimatedTokens,
                  graph: cmp.graph.estimatedTokens,
                },
                contextPreview: cmp.graph.contextPreview,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    'kotohub_impact_analysis',
    {
      description:
        'Run SQL WITH RECURSIVE multi-hop What-If Impact Analysis from a Signal, Decision, or Issue node.',
      inputSchema: {
        workspace_id: z.string().default('po-pm'),
        node_id: z.string().min(1),
        max_depth: z.number().int().min(1).max(6).default(4),
      },
    },
    async ({ workspace_id, node_id, max_depth }) => {
      const report = db.analyzeImpact(workspace_id, node_id, max_depth);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                root: { id: report.root.id, type: report.root.type, title: report.root.title },
                latencyMs: report.latencyMs,
                affectedCounts: report.affectedCounts,
                affectedOutcomes: report.affectedOutcomes.map((o) => ({ id: o.id, title: o.title })),
                affectedOpenIssues: report.affectedOpenIssues.map((i) => ({
                  id: i.id,
                  title: i.title,
                  status: i.status,
                  priority: i.priority,
                })),
                hits: report.hits.map((h) => ({
                  id: h.node.id,
                  type: h.node.type,
                  hop: h.hop,
                  severity: h.severity,
                  path: h.pathIds.join(' -> '),
                })),
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    'kotohub_diagnostics',
    {
      description:
        'Run Decision Hygiene Diagnostics (ungrounded issues, unlinked outcomes, contradicted decisions, blocked urgent issues, recursive dependency cycles).',
      inputSchema: {
        workspace_id: z.string().default('po-pm'),
      },
    },
    async ({ workspace_id }) => {
      const diag = db.runDiagnostics(workspace_id);
      return {
        content: [{ type: 'text', text: JSON.stringify(diag, null, 2) }],
      };
    },
  );

  server.registerTool(
    'kotohub_propose_from_note',
    {
      description:
        'Read-only extraction: parse a raw meeting note into a structured Signal/Decision/Issue/Outcome proposal without mutating the database.',
      inputSchema: {
        workspace_id: z.string().default('po-pm'),
        title: z.string().min(1),
        raw_text: z.string().min(1),
      },
    },
    async ({ workspace_id, title, raw_text }) => {
      const proposal = db.proposeFromRawNote(workspace_id, title, raw_text);
      return {
        content: [{ type: 'text', text: JSON.stringify(proposal, null, 2) }],
      };
    },
  );

  server.registerTool(
    'kotohub_commit_proposal',
    {
      description:
        'Guarded write: commit an extracted ontology proposal into SQLite with mandatory human approval flag and audit reason.',
      inputSchema: {
        workspace_id: z.string().default('po-pm'),
        approved: z.boolean(),
        actor: z.string().min(1).default('mcp-agent'),
        reason: z.string().min(3),
        proposal_json: z.string().min(2),
      },
    },
    async ({ workspace_id, approved, actor, reason, proposal_json }) => {
      if (!approved) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                status: 'BLOCKED',
                error: 'Human approval (approved=true) is required before mutating the ontology graph.',
              }),
            },
          ],
        };
      }
      const proposal = JSON.parse(proposal_json) as ExtractionProposal;
      const result = db.commitProposal(workspace_id, proposal, actor, reason);
      persist(db);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                status: 'COMMITTED',
                createdNodeIds: result.createdNodes.map((n) => n.id),
                createdEdgeIds: result.createdEdges.map((e) => e.id),
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
