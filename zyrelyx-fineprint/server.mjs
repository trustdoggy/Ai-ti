#!/usr/bin/env node
// Fineprint optional local server — static file server for ./app + /api/llm proxy (keeps the API key in an env var).
// Usage:
//   node server.mjs                          # serve app at http://127.0.0.1:8787
//   LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai LLM_API_KEY=... node server.mjs
// In the app: Settings → Live LLM → Base URL = http://127.0.0.1:8787/api/llm (any non-empty key field).
// Zero dependencies. Node 18+.

import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.join(__dirname, 'app');
const PORT = Number(process.env.PORT || 8787);
const LLM_BASE_URL = (process.env.LLM_BASE_URL || '').replace(/\/+$/, '');
const LLM_API_KEY = process.env.LLM_API_KEY || '';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.ics': 'text/calendar; charset=utf-8',
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Cache-Control': 'no-store', ...headers });
  res.end(body);
}

async function readBody(req, limit = 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('payload too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (req.method === 'POST' && url.pathname.startsWith('/api/llm/')) {
      if (!LLM_BASE_URL) return send(res, 503, JSON.stringify({ error: 'LLM_BASE_URL is not set on the server' }), { 'Content-Type': 'application/json' });
      const target = `${LLM_BASE_URL}/${url.pathname.replace(/^\/api\/llm\//, '')}${url.search}`;
      const body = await readBody(req);
      const upstream = await fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(LLM_API_KEY ? { Authorization: `Bearer ${LLM_API_KEY}` } : {}) },
        body,
      });
      const text = await upstream.text();
      return send(res, upstream.status, text, { 'Content-Type': 'application/json' });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method Not Allowed');
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const filePath = path.normalize(path.join(APP_DIR, rel));
    if (!filePath.startsWith(APP_DIR)) return send(res, 403, 'Forbidden');
    const st = await stat(filePath).catch(() => null);
    if (!st || !st.isFile()) return send(res, 404, 'Not Found');
    const data = await readFile(filePath);
    send(res, 200, req.method === 'HEAD' ? undefined : data, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
  } catch (err) {
    send(res, 500, JSON.stringify({ error: err.message }), { 'Content-Type': 'application/json' });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Fineprint server: http://127.0.0.1:${PORT}  (LLM proxy: ${LLM_BASE_URL ? 'configured' : 'not configured'})`);
});
