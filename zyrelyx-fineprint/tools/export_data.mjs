#!/usr/bin/env node
// Export machine-readable reference data: rulebook.json, benchmarks.json and sample-deals/*.md.
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RULEBOOK } from '../app/data/rulebook.js';
import { SAMPLES } from '../app/data/samples.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(root, 'app', 'data');

await mkdir(path.join(dataDir, 'sample-deals'), { recursive: true });
await writeFile(path.join(dataDir, 'rulebook.json'), JSON.stringify({
  schema: 'fineprint.rulebook.v1', version: '1.0', disclaimer: 'Informational review, not legal advice. Secondary sources checked 2026-12-21.',
  rules: RULEBOOK,
}, null, 2));
await writeFile(path.join(dataDir, 'benchmarks.json'), JSON.stringify({
  schema: 'fineprint.benchmarks.v1',
  benchmarks: RULEBOOK.map((r) => ({ rule_id: r.id, severity: r.severity, category: r.category, benchmark_en: r.benchmark_en, benchmark_ko: r.benchmark_ko, redline_en: r.redline_en, redline_ko: r.redline_ko, source: r.source, source_url: r.source_url })),
}, null, 2));
for (const s of SAMPLES) {
  await writeFile(path.join(dataDir, 'sample-deals', `${s.id}.md`), `<!-- Fineprint sample deal: ${s.title_en} (synthetic) -->\n\n${s.text}\n`);
}
console.log(`Exported rulebook.json (${RULEBOOK.length} rules), benchmarks.json, and ${SAMPLES.length} sample deal files.`);
