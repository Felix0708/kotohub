import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { KotoHubDB } from '../core/db.js';
import { seedAllPresets } from '../core/presets.js';
import { runBenchmarkSuite } from './benchmark.js';

async function main() {
  const db = await KotoHubDB.open();
  seedAllPresets(db);

  const report = runBenchmarkSuite(db);
  db.close();

  const mdLines = [
    `# KotoHub Retrieval Benchmark Report`,
    ``,
    `- Generated: \`${report.generatedAt}\``,
    `- Engine: \`SQLite ${report.sqliteVersion} WASM (FTS5 + Dense Vector + WITH RECURSIVE CTE)\``,
    `- Cases: \`${report.totalCases}\` multi-hop scenarios across \`po-pm\`, \`kr-jp-bd\`, \`eng-ax\``,
    ``,
    `| Retrieval Strategy | Multi-Hop Recall | Critical Hop Recall | Full Chain Hit (≥75%) | Avg Context Tokens | Avg Latency | P95 Latency |`,
    `| --- | ---: | ---: | ---: | ---: | ---: | ---: |`,
    ...report.summaries.map(
      (s) =>
        `| ${s.label} | ${(s.avgNodeRecall * 100).toFixed(1)}% | ${(s.criticalHopRecall * 100).toFixed(1)}% | ${(s.fullChainHitRate * 100).toFixed(1)}% | ${s.avgTokens} | ${s.avgLatencyMs} ms | ${s.p95LatencyMs} ms |`,
    ),
    ``,
  ];

  const outDir = join(process.cwd(), 'benchmarks');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'latest_report.json'), JSON.stringify(report, null, 2), 'utf-8');
  writeFileSync(join(outDir, 'latest_report.md'), mdLines.join('\n'), 'utf-8');

  console.log(mdLines.join('\n'));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
