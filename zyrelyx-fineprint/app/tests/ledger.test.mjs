import test from 'node:test';
import assert from 'node:assert/strict';
import { createChain, appendEntry, verifyChain, tamperChain, buildBundle, buildEvidencePackMarkdown, GENESIS_PREV } from '../js/agents/ledger.js';
import { runDeal } from '../js/core/orchestrator.js';
import { sampleById } from '../data/samples.js';
import { BUNDLE_SCHEMA, validateSchema } from '../js/core/schema.js';

test('createChain produces a genesis entry with zero prev_hash', async () => {
  const chain = await createChain({ runId: 'run_a', createdAt: '2026-12-21T00:00:00.000Z' });
  assert.equal(chain.length, 1);
  assert.equal(chain[0].index, 0);
  assert.equal(chain[0].prev_hash, GENESIS_PREV);
  assert.match(chain[0].hash, /^[0-9a-f]{64}$/);
});

test('appendEntry links each entry to the previous hash', async () => {
  const chain = await createChain({ runId: 'run_a', createdAt: '2026-12-21T00:00:00.000Z' });
  const e1 = await appendEntry(chain, { event: 'intake.committed', payload: { a: 1 }, timestamp: '2026-12-21T00:00:01.000Z' });
  const e2 = await appendEntry(chain, { event: 'counsel.committed', payload: { b: 2 }, timestamp: '2026-12-21T00:00:02.000Z' });
  assert.equal(e1.prev_hash, chain[0].hash);
  assert.equal(e2.prev_hash, e1.hash);
  assert.equal(e2.index, 2);
});

test('verifyChain accepts an untampered chain', async () => {
  const chain = await createChain({ runId: 'run_a', createdAt: '2026-12-21T00:00:00.000Z' });
  await appendEntry(chain, { event: 'a', payload: 1, timestamp: '2026-12-21T00:00:01.000Z' });
  await appendEntry(chain, { event: 'b', payload: 2, timestamp: '2026-12-21T00:00:02.000Z' });
  const res = await verifyChain(chain);
  assert.deepEqual({ ok: res.ok, checked: res.checked, brokenAt: res.brokenAt }, { ok: true, checked: 3, brokenAt: null });
});

test('changing one byte of a payload hash breaks verification at that block', async () => {
  const chain = await createChain({ runId: 'run_a', createdAt: '2026-12-21T00:00:00.000Z' });
  await appendEntry(chain, { event: 'a', payload: 1, timestamp: '2026-12-21T00:00:01.000Z' });
  await appendEntry(chain, { event: 'b', payload: 2, timestamp: '2026-12-21T00:00:02.000Z' });
  const tampered = tamperChain(chain, 1, 'payload_hash');
  const res = await verifyChain(tampered);
  assert.equal(res.ok, false);
  assert.equal(res.brokenAt, 1);
  assert.equal(res.reason, 'hash_mismatch');
  // original unchanged
  assert.equal((await verifyChain(chain)).ok, true);
});

test('tampering with prev_hash of a later block is detected there', async () => {
  const chain = await createChain({ runId: 'run_a', createdAt: '2026-12-21T00:00:00.000Z' });
  await appendEntry(chain, { event: 'a', payload: 1, timestamp: '2026-12-21T00:00:01.000Z' });
  await appendEntry(chain, { event: 'b', payload: 2, timestamp: '2026-12-21T00:00:02.000Z' });
  const tampered = tamperChain(chain, 2, 'prev_hash');
  const res = await verifyChain(tampered);
  assert.equal(res.ok, false);
  assert.equal(res.brokenAt, 2);
  assert.equal(res.reason, 'prev_hash_mismatch');
});

test('verifyChain rejects empty, malformed and reordered chains', async () => {
  assert.equal((await verifyChain([])).ok, false);
  assert.equal((await verifyChain(null)).ok, false);
  const chain = await createChain({ runId: 'run_a', createdAt: '2026-12-21T00:00:00.000Z' });
  await appendEntry(chain, { event: 'a', payload: 1 });
  const reordered = [chain[1], chain[0]];
  const res = await verifyChain(reordered);
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'index_mismatch');
});

test('a full pipeline run seals a bundle that validates against the bundle schema', async () => {
  const run = await runDeal({ text: sampleById('ugc_beauty_risky').text, createdAt: '2026-12-21T01:00:00.000Z' });
  assert.deepEqual(validateSchema(BUNDLE_SCHEMA, run.bundle), []);
  assert.equal(run.bundle.chain.length, run.chain.length);
  assert.equal((await verifyChain(run.bundle.chain)).ok, true);
  assert.equal(run.bundle.document.sha256, run.doc.sha256);
});

test('evidence-pack.md includes findings, quotes, chain head and disclaimer', async () => {
  const run = await runDeal({ text: sampleById('injection_attack').text, createdAt: '2026-12-21T01:00:00.000Z' });
  const md = buildEvidencePackMarkdown(run);
  assert.match(md, /# Fineprint Evidence Pack/);
  assert.match(md, /Document SHA-256/);
  assert.match(md, /not legal advice/i);
  assert.match(md, /Prompt|injection/i);
  assert.match(md, new RegExp(run.chain[run.chain.length - 1].hash.slice(0, 16)));
  assert.match(md, /R05/);
});

test('buildBundle records trace hashes without fabricating metrics', async () => {
  const run = await runDeal({ text: sampleById('gaming_benign').text, createdAt: '2026-12-21T01:00:00.000Z' });
  const bundle = await buildBundle(run);
  assert.equal(bundle.trace_summary.length, run.trace.length);
  for (const t of bundle.trace_summary) {
    assert.equal(typeof t.ms, 'number');
    assert.ok(t.in_hash === null || /^[0-9a-f]{64}$/.test(t.in_hash));
  }
});
