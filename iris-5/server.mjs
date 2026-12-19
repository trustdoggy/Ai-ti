#!/usr/bin/env node
// Handnote local server — zero dependencies (Node 18+).
//
//   node server.mjs                     → demo mode, http://127.0.0.1:8787
//   SIGN_SPEAK_API_KEY=s8k_sk_... node server.mjs
//                                        → live mode: serves the app and proxies
//                                          /api/sign-speak/* to Sign-Speak with
//                                          the key added on the server, so the
//                                          secret key never reaches the browser.
//
// Environment:
//   PORT (default 8787), HOST (default 127.0.0.1),
//   SIGN_SPEAK_API_KEY, SIGN_SPEAK_API_BASE (default https://api.sign-speak.com/v1)

import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const HERE = fileURLToPath(import.meta.url);

async function loadDotEnv() {
  try {
    const text = await readFile(path.join(ROOT, '.env'), 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
      if (!m) continue;
      if (process.env[m[1]] !== undefined) continue;
      let v = m[2].trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      process.env[m[1]] = v;
    }
  } catch {
    /* no .env file — fine */
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.srt': 'application/x-subrip; charset=utf-8',
  '.vtt': 'text/vtt; charset=utf-8',
};

const MAX_BODY_BYTES = 210 * 1024 * 1024; // the API allows uploads up to 10 GB; 210 MB covers short clips
const RESPONSE_HEADERS_TO_COPY = [
  'content-type',
  'request-id',
  'location',
  'idempotent-replayed',
  'retry-after',
  'x-ratelimit-limit-requests',
  'x-ratelimit-remaining-requests',
  'x-ratelimit-reset-requests',
  'x-ratelimit-limit-input-seconds',
  'x-ratelimit-remaining-input-seconds',
  'x-ratelimit-reset-input-seconds',
];
const REQUEST_HEADERS_TO_COPY = ['content-type', 'accept', 'idempotency-key', 'sign-speak-beta'];

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Request body too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function createHandnoteServer() {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      const pathname = url.pathname;

      if (pathname === '/api/health' && req.method === 'GET') {
        return json(res, 200, { ok: true, name: 'handnote', version: '1.0.0', live: !!process.env.SIGN_SPEAK_API_KEY });
      }

      if (pathname === '/api/config' && req.method === 'GET') {
        return json(res, 200, {
          ok: true,
          live: !!process.env.SIGN_SPEAK_API_KEY,
          keySource: process.env.SIGN_SPEAK_API_KEY ? 'server' : null,
        });
      }

      if (pathname.startsWith('/api/sign-speak/')) {
        return await proxySignSpeak(req, res, url);
      }

      if (pathname.startsWith('/api/')) {
        return json(res, 404, { error: { code: 'not_found', message: 'Unknown API route' } });
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { allow: 'GET, HEAD' });
        return res.end('Method Not Allowed');
      }

      return await serveStatic(req, res, pathname);
    } catch (err) {
      const status = err?.statusCode || 500;
      if (!res.headersSent) json(res, status, { error: { code: 'server_error', message: String(err?.message || err) } });
      else res.end();
    }
  });
}

async function serveStatic(req, res, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400);
    return res.end('Bad Request');
  }
  if (decoded.includes('\0')) {
    res.writeHead(400);
    return res.end('Bad Request');
  }
  let rel = decoded === '/' ? '/index.html' : decoded;
  if (!rel.endsWith('/') && !path.extname(rel)) {
    // /handnote/ style directory links → index.html
    try {
      const s = await stat(path.join(ROOT, rel));
      if (s.isDirectory()) rel = `${rel.replace(/\/+$/, '')}/index.html`;
    } catch {
      /* fallthrough to 404 */
    }
  }
  const parts = rel.split('/').filter(Boolean);
  if (parts.some((p) => p.startsWith('.') || p === 'node_modules' || p === 'server.mjs')) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end('Not found');
  }
  const filePath = path.normalize(path.join(ROOT, rel));
  if (!filePath.startsWith(ROOT + path.sep)) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end('Forbidden');
  }
  let data;
  try {
    const s = await stat(filePath);
    if (s.isDirectory()) {
      rel = `${rel.replace(/\/+$/, '')}/index.html`;
      data = await readFile(path.join(ROOT, rel));
    } else {
      data = await readFile(filePath);
    }
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end('Not found');
  }
  const type = MIME[path.extname(rel).toLowerCase()] || 'application/octet-stream';
  res.writeHead(200, {
    'content-type': type,
    'content-length': data.length,
    'cache-control': 'no-cache',
    'x-content-type-options': 'nosniff',
  });
  if (req.method === 'HEAD') return res.end();
  res.end(data);
}

async function proxySignSpeak(req, res, url) {
  const key = process.env.SIGN_SPEAK_API_KEY || '';
  if (!key) {
    return json(res, 503, {
      error: { type: 'server_error', code: 'no_server_key', message: 'SIGN_SPEAK_API_KEY is not set on this server.' },
      request_id: 'handnote_server',
    });
  }
  const upstreamBase = (process.env.SIGN_SPEAK_API_BASE || 'https://api.sign-speak.com/v1').replace(/\/+$/, '');
  const rest = url.pathname.slice('/api/sign-speak'.length) || '/';
  const target = `${upstreamBase}${rest}${url.search}`;

  const headers = {};
  for (const name of REQUEST_HEADERS_TO_COPY) {
    const v = req.headers[name];
    if (v !== undefined) headers[name] = Array.isArray(v) ? v.join(', ') : v;
  }
  headers.authorization = `Bearer ${key}`;

  let body;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    try {
      body = await readBody(req);
    } catch (err) {
      return json(res, err.statusCode || 400, { error: { type: 'invalid_request_error', code: 'payload_too_large', message: err.message } });
    }
  }

  let upstream;
  try {
    upstream = await fetch(target, { method: req.method, headers, body });
  } catch (err) {
    return json(res, 502, {
      error: { type: 'server_error', code: 'upstream_unreachable', message: `Could not reach Sign-Speak: ${err?.message || err}` },
      request_id: 'handnote_server',
    });
  }

  const outHeaders = {};
  for (const name of RESPONSE_HEADERS_TO_COPY) {
    const v = upstream.headers.get(name);
    if (v !== null) outHeaders[name] = v;
  }
  outHeaders['cache-control'] = 'no-store';
  const buf = Buffer.from(await upstream.arrayBuffer());
  outHeaders['content-length'] = buf.length;
  res.writeHead(upstream.status, outHeaders);
  if (req.method === 'HEAD') return res.end();
  res.end(buf);
}

function start() {
  const port = Number(process.env.PORT || 8787);
  const host = process.env.HOST || '127.0.0.1';
  const server = createHandnoteServer();
  server.listen(port, host, () => {
    const live = !!process.env.SIGN_SPEAK_API_KEY;
    console.log(`Handnote listening on http://${host}:${port} — ${live ? 'LIVE mode (server key)' : 'demo mode (no SIGN_SPEAK_API_KEY)'}`);
  });
  return server;
}

await loadDotEnv();

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(HERE)) {
  start();
}

export { createHandnoteServer };
