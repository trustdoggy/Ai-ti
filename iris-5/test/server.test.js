import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

const upstreamCalls = [];
let upstream;
let upstreamPort;

function startUpstream() {
  return new Promise((resolve) => {
    upstream = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        upstreamCalls.push({ method: req.method, url: req.url, headers: req.headers, body });
        const send = (status, payload, headers = {}) => {
          const text = JSON.stringify(payload);
          res.writeHead(status, { 'content-type': 'application/json', 'request-id': 'req_up', ...headers });
          res.end(text);
        };
        if (req.method === 'GET' && req.url.startsWith('/v1/models')) {
          return send(200, { data: [{ id: 'iris.5.glance', modality: 'slr' }] }, { 'request-id': 'req_up_models' });
        }
        if (req.method === 'POST' && req.url === '/v1/sign/translations') {
          return send(202, { id: 'slrtx_up', object: 'sign.translation', status: 'queued' }, { location: '/v1/sign/translations/slrtx_up', 'request-id': 'req_up_translate' });
        }
        if (req.method === 'POST' && req.url === '/v1/files') {
          return send(201, { id: 'file_up', object: 'file', status: 'processing', bytes: body.length }, { 'request-id': 'req_up_files' });
        }
        if (req.method === 'POST' && req.url === '/v1/audio/speech') {
          return send(402, { error: { type: 'billing_error', code: 'insufficient_credits', message: 'No credits left.' }, request_id: 'req_up_402' }, { 'request-id': 'req_up_402' });
        }
        return send(200, { ok: true, echoMethod: req.method, echoUrl: req.url });
      });
    });
    upstream.listen(0, '127.0.0.1', () => {
      upstreamPort = upstream.address().port;
      resolve();
    });
  });
}

function startHandnote(extraEnv) {
  return new Promise((resolve, reject) => {
    freePort().then((port) => {
      const child = spawn(process.execPath, ['server.mjs'], {
        cwd: ROOT,
        env: {
          ...process.env,
          PORT: String(port),
          HOST: '127.0.0.1',
          SIGN_SPEAK_API_KEY: '',
          SIGN_SPEAK_API_BASE: `http://127.0.0.1:${upstreamPort}/v1`,
          ...extraEnv,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      const timer = setTimeout(() => reject(new Error(`server did not start: ${out}`)), 10000);
      const onData = (d) => {
        out += d.toString();
        if (out.includes('listening on')) {
          clearTimeout(timer);
          resolve({
            port,
            base: `http://127.0.0.1:${port}`,
            child,
            stop: () =>
              new Promise((res) => {
                if (child.exitCode !== null) return res();
                child.once('exit', () => res());
                child.kill('SIGTERM');
              }),
          });
        }
      };
      child.stdout.on('data', onData);
      child.stderr.on('data', onData);
      child.once('exit', (code) => {
        if (!out.includes('listening on')) {
          clearTimeout(timer);
          reject(new Error(`server exited (${code}): ${out}`));
        }
      });
    }, reject);
  });
}

let live; // server with SIGN_SPEAK_API_KEY
let demo; // server without a key

before(async () => {
  await startUpstream();
  live = await startHandnote({ SIGN_SPEAK_API_KEY: 'test_secret_key' });
  demo = await startHandnote({ SIGN_SPEAK_API_KEY: '' });
});

after(async () => {
  await live?.stop();
  await demo?.stop();
  await new Promise((res) => upstream?.close(() => res()));
});

test('health and config report the server key without revealing it', async () => {
  const health = await (await fetch(`${live.base}/api/health`)).json();
  assert.equal(health.ok, true);
  assert.equal(health.name, 'handnote');
  assert.equal(health.live, true);

  const cfg = await (await fetch(`${live.base}/api/config`)).json();
  assert.equal(cfg.live, true);
  assert.equal(cfg.keySource, 'server');
  assert.equal(JSON.stringify(cfg).includes('test_secret_key'), false);

  const demoCfg = await (await fetch(`${demo.base}/api/config`)).json();
  assert.equal(demoCfg.live, false);
  assert.equal(demoCfg.keySource, null);
});

test('serves the app, its modules and styles with the right content types', async () => {
  const html = await fetch(`${live.base}/`);
  assert.equal(html.status, 200);
  assert.match(html.headers.get('content-type'), /text\/html/);
  const text = await html.text();
  assert.ok(text.includes('Handnote'));
  assert.ok(text.includes('./js/main.js'));

  const js = await fetch(`${live.base}/js/app.js`);
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type'), /text\/javascript/);

  const css = await fetch(`${live.base}/css/styles.css`);
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type'), /text\/css/);

  const missing = await fetch(`${live.base}/nope.html`);
  assert.equal(missing.status, 404);
});

test('dotfiles, server.mjs and path traversal are not served', async () => {
  for (const p of ['/.env', '/.gitignore', '/server.mjs', '/..%2f..%2fetc%2fpasswd', '/js/..%2f..%2fpackage.json']) {
    const res = await fetch(`${live.base}${p}`);
    assert.ok([403, 404].includes(res.status), `${p} → ${res.status}`);
  }
});

test('static routes reject non-GET methods', async () => {
  const res = await fetch(`${live.base}/`, { method: 'POST' });
  assert.equal(res.status, 405);
  assert.equal(res.headers.get('allow'), 'GET, HEAD');
});

test('proxy adds the server key and forwards JSON bodies and headers', async () => {
  upstreamCalls.length = 0;
  const res = await fetch(`${live.base}/api/sign-speak/sign/translations`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': 'key-123' },
    body: JSON.stringify({ model: 'iris.5.glance', input: { file_id: 'file_1' } }),
  });
  assert.equal(res.status, 202);
  assert.equal(res.headers.get('request-id'), 'req_up_translate');
  assert.equal(res.headers.get('location'), '/v1/sign/translations/slrtx_up');
  const body = await res.json();
  assert.equal(body.id, 'slrtx_up');

  assert.equal(upstreamCalls.length, 1);
  const call = upstreamCalls[0];
  assert.equal(call.method, 'POST');
  assert.equal(call.url, '/v1/sign/translations');
  assert.equal(call.headers.authorization, 'Bearer test_secret_key');
  assert.equal(call.headers['idempotency-key'], 'key-123');
  assert.deepEqual(JSON.parse(call.body), { model: 'iris.5.glance', input: { file_id: 'file_1' } });
});

test('proxy forwards GET query strings', async () => {
  const res = await fetch(`${live.base}/api/sign-speak/models?modality=slr`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('request-id'), 'req_up_models');
  const last = upstreamCalls[upstreamCalls.length - 1];
  assert.equal(last.method, 'GET');
  assert.equal(last.url, '/v1/models?modality=slr');
  assert.equal(last.headers.authorization, 'Bearer test_secret_key');
});

test('proxy passes multipart uploads through byte for byte', async () => {
  const boundary = '----handnoteTestBoundary';
  const payload = `--${boundary}\r\nContent-Disposition: form-data; name="purpose"\r\n\r\ninput\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.webm"\r\nContent-Type: video/webm\r\n\r\nBINARY\r\n--${boundary}--\r\n`;
  const res = await fetch(`${live.base}/api/sign-speak/files`, {
    method: 'POST',
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    body: payload,
  });
  assert.equal(res.status, 201);
  const last = upstreamCalls[upstreamCalls.length - 1];
  assert.equal(last.url, '/v1/files');
  assert.equal(last.headers['content-type'], `multipart/form-data; boundary=${boundary}`);
  assert.equal(last.body, payload);
  assert.equal(last.headers.authorization, 'Bearer test_secret_key');
});

test('proxy passes API error responses through unchanged', async () => {
  const res = await fetch(`${live.base}/api/sign-speak/audio/speech`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'tts.1', input: 'hi', voice: 'default-female' }),
  });
  assert.equal(res.status, 402);
  assert.equal(res.headers.get('request-id'), 'req_up_402');
  const body = await res.json();
  assert.equal(body.error.code, 'insufficient_credits');
  assert.equal(body.request_id, 'req_up_402');
});

test('without a server key the proxy is disabled and the app stays in demo mode', async () => {
  const res = await fetch(`${demo.base}/api/sign-speak/models`);
  assert.equal(res.status, 503);
  const body = await res.json();
  assert.equal(body.error.code, 'no_server_key');
});

test('unknown API routes return a JSON 404', async () => {
  const res = await fetch(`${live.base}/api/nope`);
  assert.equal(res.status, 404);
  const body = await res.json();
  assert.equal(body.error.code, 'not_found');
});
