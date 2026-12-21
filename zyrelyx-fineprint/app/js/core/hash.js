// Fineprint core/hash.js — WebCrypto SHA-256 helpers (browser + Node 20+ globalThis.crypto.subtle).

import { canonicalJSON } from './text.js';

const encoder = new TextEncoder();

export async function sha256Hex(input) {
  const bytes = typeof input === 'string' ? encoder.encode(input) : input;
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function sha256HexSyncFallback(input) {
  // Not used in the app; kept out of the bundle purposefully. All hashing goes through WebCrypto.
  throw new Error('sha256HexSyncFallback is not available; use await sha256Hex()');
}

export async function hashObject(obj) {
  return sha256Hex(canonicalJSON(obj));
}

/** Idempotency key: sha256(run_id | step | input_hash). */
export async function stepKey(runId, step, inputHash) {
  return sha256Hex(`${runId}|${step}|${inputHash}`);
}
