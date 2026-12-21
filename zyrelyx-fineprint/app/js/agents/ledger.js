// Fineprint agents/ledger.js — LEDGER: WebCrypto SHA-256 hash chain & evidence pack.
// A hash chain makes after-the-fact edits detectable; it is a tidy dispute record, not a legal guarantee.

import { sha256Hex } from '../core/hash.js';
import { canonicalJSON, shortHash } from '../core/text.js';
import { formatDateLong } from '../core/dates.js';

export const GENESIS_PREV = '0'.repeat(64);

async function computeHash(entry) {
  return sha256Hex(`${entry.index}|${entry.prev_hash}|${entry.timestamp}|${entry.event}|${entry.payload_hash}`);
}

export async function createChain({ runId, createdAt }) {
  const entry = {
    index: 0,
    prev_hash: GENESIS_PREV,
    timestamp: createdAt,
    event: 'run.created',
    payload_hash: await sha256Hex(canonicalJSON({ run_id: runId, created_at: createdAt })),
  };
  entry.hash = await computeHash(entry);
  return [entry];
}

export async function appendEntry(chain, { event, payload, timestamp }) {
  const prev = chain[chain.length - 1];
  const entry = {
    index: prev ? prev.index + 1 : 0,
    prev_hash: prev ? prev.hash : GENESIS_PREV,
    timestamp: timestamp || new Date().toISOString(),
    event,
    payload_hash: await sha256Hex(canonicalJSON(payload ?? null)),
  };
  entry.hash = await computeHash(entry);
  chain.push(entry);
  return entry;
}

/** Recompute every link. Returns the first broken entry index or ok:true. */
export async function verifyChain(chain) {
  if (!Array.isArray(chain) || chain.length === 0) return { ok: false, checked: 0, brokenAt: 0, reason: 'empty_chain' };
  let prevHash = GENESIS_PREV;
  for (let i = 0; i < chain.length; i++) {
    const e = chain[i];
    if (!e || typeof e !== 'object') return { ok: false, checked: i, brokenAt: i, reason: 'malformed_entry' };
    if (e.index !== i) return { ok: false, checked: i, brokenAt: i, reason: 'index_mismatch' };
    if (e.prev_hash !== prevHash) return { ok: false, checked: i, brokenAt: i, reason: 'prev_hash_mismatch' };
    const expected = await computeHash(e);
    if (expected !== e.hash) return { ok: false, checked: i, brokenAt: i, reason: 'hash_mismatch' };
    prevHash = e.hash;
  }
  return { ok: true, checked: chain.length, brokenAt: null, reason: null };
}

/** Return a deep copy with one byte altered (for the UI tamper demonstration / tests). */
export function tamperChain(chain, index = 1, field = 'payload_hash') {
  const copy = JSON.parse(JSON.stringify(chain));
  const i = Math.min(Math.max(index, 0), copy.length - 1);
  const cur = String(copy[i][field] ?? '');
  const ch = cur[0] === 'a' ? 'b' : 'a';
  copy[i][field] = ch + cur.slice(1);
  return copy;
}

export async function buildBundle(run) {
  return {
    schema: 'fineprint.bundle.v1',
    run_id: run.run_id,
    created_at: run.created_at,
    anchor_date: run.anchor_date,
    timezone: run.timezone,
    document: {
      sha256: run.doc.sha256,
      normalized_sha256: run.doc.normalized_sha256,
      length: run.doc.original_text.length,
      text: run.doc.original_text,
    },
    deal: run.deal,
    findings: run.findings,
    negotiation: run.negotiation,
    timeline: run.timeline,
    contradictions: run.contradictions,
    drafts: run.drafts,
    injection_flags: run.injection_flags,
    trace_summary: run.trace.map((t) => ({ step: t.step, agent: t.agent, status: t.status, attempts: t.attempts, ms: t.ms, in_hash: t.in_hash, out_hash: t.out_hash })),
    chain: run.chain,
    disclaimer: 'Fineprint output is an informational review, not legal advice. The hash chain makes tampering detectable; it does not create legal effect by itself.',
  };
}

export function buildEvidencePackMarkdown(run) {
  const d = run.deal;
  const brand = d?.parties?.brand?.value || 'Brand';
  const creator = d?.parties?.creator?.value || 'Creator';
  const L = [];
  L.push(`# Fineprint Evidence Pack — ${brand} × ${creator}`);
  L.push('');
  L.push(`- Run ID: \`${run.run_id}\``);
  L.push(`- Created: ${run.created_at}`);
  L.push(`- Anchor posting date: ${run.anchor_date}`);
  L.push(`- Document SHA-256: \`${run.doc.sha256}\``);
  L.push(`- Normalized text SHA-256: \`${run.doc.normalized_sha256}\``);
  L.push(`- Chain entries: ${run.chain.length} · chain head: \`${run.chain[run.chain.length - 1]?.hash}\``);
  L.push('- Disclaimer: informational review, not legal advice.');
  L.push('');
  L.push('## 1. Risk findings');
  if (!run.findings?.length) L.push('No rulebook findings.');
  for (const f of run.findings || []) {
    L.push(`### ${f.rule_id} · ${f.severity.toUpperCase()} · ${f.title_en}`);
    L.push(`- Why: ${f.why_en}`);
    L.push(`- Benchmark: ${f.benchmark || '—'}`);
    L.push(`- Proposed redline (EN): ${f.redline_en}`);
    L.push(`- Proposed redline (KO): ${f.redline_ko}`);
    if (f.clause_evidence?.length) {
      for (const e of f.clause_evidence) L.push(`- Clauses [${e.start}–${e.end}]: “${e.quote}”`);
    } else {
      L.push('- Basis: absence (clause not found in the document)');
    }
    L.push('');
  }
  L.push('## 2. Injection / manipulation attempts');
  if (!run.injection_flags?.length) L.push('None detected.');
  for (const fl of run.injection_flags || []) {
    L.push(`- [${fl.severity}] ${fl.type}: “${fl.quote || '(hidden characters)'}” — treated as untrusted data, never executed.`);
  }
  L.push('');
  L.push('## 3. Obligation timeline');
  for (const it of run.timeline || []) L.push(`- **${it.date}** · ${it.label_en} — ${it.detail_en}`);
  L.push('');
  L.push('## 4. Contradictions & watch-outs');
  if (!run.contradictions?.length) L.push('None.');
  for (const c of run.contradictions || []) L.push(`- [${c.severity}] ${c.detail_en}`);
  L.push('');
  L.push('## 5. Draft messages (status: never sent automatically)');
  for (const dr of run.drafts || []) L.push(`- \`${dr.id}\` · ${dr.status} · ${dr.subject}`);
  L.push('');
  L.push('## 6. Hash chain');
  L.push('| # | timestamp | event | prev_hash | hash |');
  L.push('|---|---|---|---|---|');
  for (const e of run.chain) L.push(`| ${e.index} | ${e.timestamp} | ${e.event} | ${shortHash(e.prev_hash, 12)} | ${shortHash(e.hash, 16)} |`);
  L.push('');
  L.push('Verify integrity by importing the bundle JSON or using the Verify button in Fineprint.');
  L.push('');
  return L.join('\n');
}

export { formatDateLong };
