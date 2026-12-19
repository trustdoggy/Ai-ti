import test from 'node:test';
import assert from 'node:assert/strict';
import { SignSpeakClient, LiveBackend, ApiError } from '../js/api.js';
import { API_BASE, MODELS } from '../js/config.js';

function jsonResponse(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function makeFetch(queue) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', headers: init.headers || {}, body: init.body });
    if (!queue.length) throw new Error(`unexpected fetch: ${init.method || 'GET'} ${url}`);
    const next = queue.shift();
    if (typeof next === 'function') return next(url, init);
    if (next instanceof Error) throw next;
    return next;
  };
  fn.calls = calls;
  fn.remaining = () => queue.length;
  return fn;
}

const UUID = '11111111-2222-4333-8444-555555555555';
const noSleep = async () => {};

function newClient(fetchImpl, extra = {}) {
  return new SignSpeakClient({
    apiKey: 's8k_sk_test',
    fetchImpl,
    sleep: noSleep,
    randomUUID: () => UUID,
    pollMs: 100,
    maxPollMs: 150,
    ...extra,
  });
}

test('createTranslation posts JSON with bearer auth and an Idempotency-Key', async () => {
  const fetchImpl = makeFetch([jsonResponse(202, { id: 'slrtx_1', object: 'sign.translation', status: 'queued' }, { location: '/v1/sign/translations/slrtx_1', 'request-id': 'req_1' })]);
  const calls = [];
  const client = newClient(fetchImpl, { onCall: (c) => calls.push(c) });
  const job = await client.createTranslation({ fileId: 'file_1', model: 'iris.5.glance' });
  assert.equal(job.id, 'slrtx_1');

  const [call] = fetchImpl.calls;
  assert.equal(call.url, `${API_BASE}/sign/translations`);
  assert.equal(call.method, 'POST');
  assert.equal(call.headers.Authorization, 'Bearer s8k_sk_test');
  assert.equal(call.headers['Content-Type'], 'application/json');
  assert.equal(call.headers['Idempotency-Key'], UUID);
  assert.deepEqual(JSON.parse(call.body), {
    model: 'iris.5.glance',
    input: { file_id: 'file_1' },
    response_format: 'srt',
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].requestId, 'req_1');
  assert.equal(calls[0].status, 202);
  assert.equal(calls[0].path, '/sign/translations');
});

test('uploadFile sends purpose before file in multipart form data', async () => {
  const fetchImpl = makeFetch([jsonResponse(201, { id: 'file_1', object: 'file', status: 'processing', bytes: 3 })]);
  const client = newClient(fetchImpl);
  const blob = new Blob(['abc'], { type: 'video/webm' });
  await client.uploadFile(blob, 'mina.webm');

  const [call] = fetchImpl.calls;
  assert.equal(call.url, `${API_BASE}/files`);
  assert.equal(call.method, 'POST');
  assert.ok(call.body instanceof FormData);
  assert.deepEqual([...call.body.keys()], ['purpose', 'file']);
  assert.equal(call.body.get('purpose'), 'input');
  const file = call.body.get('file');
  assert.equal(file.name, 'mina.webm');
  // Content-Type is left to fetch so the multipart boundary is correct
  assert.equal(call.headers['Content-Type'], undefined);
  assert.equal(call.headers.Authorization, 'Bearer s8k_sk_test');
});

test('proxy mode calls the same-origin proxy and sends no Authorization header', async () => {
  const fetchImpl = makeFetch([jsonResponse(200, { data: [{ id: 'iris.5.glance', modality: 'slr' }] })]);
  const client = new SignSpeakClient({ proxy: true, apiKey: 'should_not_be_sent', fetchImpl, sleep: noSleep });
  const models = await client.listModels({ modality: 'slr' });
  assert.equal(models.data.length, 1);
  assert.equal(fetchImpl.calls[0].url, '/api/sign-speak/models?modality=slr');
  assert.equal(fetchImpl.calls[0].headers.Authorization, undefined);
});

test('waitForFile polls until the file is ready, backing off between reads', async () => {
  const fetchImpl = makeFetch([
    jsonResponse(200, { id: 'file_1', status: 'processing' }),
    jsonResponse(200, { id: 'file_1', status: 'processing' }),
    jsonResponse(200, { id: 'file_1', status: 'ready', duration_sec: 9.4 }),
  ]);
  const sleeps = [];
  const client = newClient(fetchImpl, { sleep: async (ms) => sleeps.push(ms) });
  const file = await client.waitForFile('file_1');
  assert.equal(file.status, 'ready');
  assert.equal(file.duration_sec, 9.4);
  assert.deepEqual(sleeps, [100, 140]);
  assert.equal(fetchImpl.calls.length, 3);
  assert.equal(fetchImpl.calls[0].url, `${API_BASE}/files/file_1`);
});

test('waitForTranslation reports progress and returns the completed job', async () => {
  const fetchImpl = makeFetch([
    jsonResponse(200, { id: 'slrtx_1', status: 'queued' }),
    jsonResponse(200, { id: 'slrtx_1', status: 'in_progress' }),
    jsonResponse(200, { id: 'slrtx_1', status: 'completed', text: 'Hello.', segments: [{ id: 's1', start: 0, end: 1, text: 'Hello.' }] }),
  ]);
  const client = newClient(fetchImpl);
  const seen = [];
  const done = await client.waitForTranslation('slrtx_1', { onUpdate: (t) => seen.push(t.status) });
  assert.equal(done.status, 'completed');
  assert.deepEqual(seen, ['queued', 'in_progress', 'completed']);
});

test('waitForTranslation times out with a clear error code', async () => {
  let t = 0;
  const fetchImpl = makeFetch([
    () => jsonResponse(200, { id: 'slrtx_1', status: 'in_progress' }),
    () => jsonResponse(200, { id: 'slrtx_1', status: 'in_progress' }),
  ]);
  const client = newClient(fetchImpl, { now: () => (t += 100000), timeoutMs: 150000, sleep: noSleep });
  await assert.rejects(() => client.waitForTranslation('slrtx_1'), (err) => err instanceof ApiError && err.code === 'timeout');
});

test('API errors become ApiError with status, code and request id', async () => {
  const fetchImpl = makeFetch([
    jsonResponse(402, { error: { type: 'billing_error', code: 'insufficient_credits', message: 'No credits left.', param: null }, request_id: 'req_body' }, { 'request-id': 'req_header' }),
    jsonResponse(429, { error: { type: 'rate_limit_error', code: 'rate_limited', message: 'Slow down.' } }, { 'request-id': 'req_429', 'retry-after': '7' }),
  ]);
  const client = newClient(fetchImpl);

  await assert.rejects(
    () => client.createGeneration({ text: 'hi', avatar: 'v2-subject-2' }),
    (err) => {
      assert.ok(err instanceof ApiError);
      assert.equal(err.status, 402);
      assert.equal(err.code, 'insufficient_credits');
      assert.equal(err.message, 'No credits left.');
      assert.equal(err.requestId, 'req_body');
      return true;
    },
  );
  await assert.rejects(
    () => client.listModels(),
    (err) => {
      assert.equal(err.status, 429);
      assert.equal(err.code, 'rate_limited');
      assert.equal(err.requestId, 'req_429');
      assert.equal(err.retryAfter, 7);
      return true;
    },
  );
});

test('a network failure becomes ApiError(network_error) and is logged', async () => {
  const fetchImpl = makeFetch([new TypeError('fetch failed')]);
  const calls = [];
  const client = newClient(fetchImpl, { onCall: (c) => calls.push(c) });
  await assert.rejects(() => client.listModels(), (err) => err instanceof ApiError && err.code === 'network_error' && err.status === 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].status, 0);
});

test('synthesizeSpeech returns an audio Blob (synchronous endpoint)', async () => {
  const mp3 = new Uint8Array([0x49, 0x44, 0x33, 1, 2, 3, 4]);
  const fetchImpl = makeFetch([new Response(mp3, { status: 200, headers: { 'content-type': 'audio/mpeg' } })]);
  const client = newClient(fetchImpl);
  const blob = await client.synthesizeSpeech({ text: 'Hello Grandma.', voice: 'default-male' });
  assert.ok(blob instanceof Blob);
  assert.equal(blob.size, 7);
  const [call] = fetchImpl.calls;
  assert.equal(call.url, `${API_BASE}/audio/speech`);
  assert.deepEqual(JSON.parse(call.body), { model: 'tts.1', input: 'Hello Grandma.', voice: 'default-male' });
});

test('createTranscription and createGeneration put the right fields in the body', async () => {
  const fetchImpl = makeFetch([
    jsonResponse(202, { id: 'asrtx_1', status: 'queued' }),
    jsonResponse(202, { id: 'slggen_1', status: 'queued' }),
  ]);
  const client = newClient(fetchImpl);
  await client.createTranscription({ fileId: 'file_2' });
  assert.deepEqual(JSON.parse(fetchImpl.calls[0].body), {
    model: MODELS.asr,
    input: { file_id: 'file_2' },
    response_format: 'json',
  });

  await client.createGeneration({
    text: 'Sunday at noon works for me.',
    avatar: 'v2-subject-2',
    background: 'solid',
    backgroundColor: '#F6EEE2',
  });
  assert.deepEqual(JSON.parse(fetchImpl.calls[1].body), {
    model: MODELS.slg,
    input: { text: 'Sunday at noon works for me.' },
    avatar: 'v2-subject-2',
    size: '720p',
    background: 'solid',
    background_color: '#F6EEE2',
  });
});

test('createGeneration sends timed segments when they are provided', async () => {
  const fetchImpl = makeFetch([jsonResponse(202, { id: 'slggen_2', status: 'queued' })]);
  const client = newClient(fetchImpl);
  await client.createGeneration({
    text: 'ignored when segments are present',
    segments: [
      { id: 'seg_a', start: 0, end: 2.4, text: 'Hey Mina.' },
      { id: 'seg_b', start: 2.4, end: 5.8, text: 'Are you free on Saturday?' },
    ],
    avatar: 'v2-subject-1',
  });
  const body = JSON.parse(fetchImpl.calls[0].body);
  assert.deepEqual(body.input, {
    segments: [
      { start: 0, end: 2.4, text: 'Hey Mina.' },
      { start: 2.4, end: 5.8, text: 'Are you free on Saturday?' },
    ],
  });
});

test('sendFeedback posts the segment, rating and correction', async () => {
  const fetchImpl = makeFetch([jsonResponse(201, { id: 'fb_1', object: 'feedback', segment_id: 'seg_1', created_at: 1 })]);
  const client = newClient(fetchImpl);
  const fb = await client.sendFeedback({ segmentId: 'seg_1', rating: 'bad', correction: 'Thank you for the package.' });
  assert.equal(fb.id, 'fb_1');
  assert.equal(fetchImpl.calls[0].url, `${API_BASE}/feedback`);
  assert.deepEqual(JSON.parse(fetchImpl.calls[0].body), {
    segment_id: 'seg_1',
    rating: 'bad',
    correction: 'Thank you for the package.',
  });
});

test('getUsage sends a 30-day window grouped by modality', async () => {
  const fetchImpl = makeFetch([jsonResponse(200, { object: 'usage_report', data: [] })]);
  const client = newClient(fetchImpl, { now: () => 1_800_000_000_000 });
  await client.getUsage();
  const url = new URL(fetchImpl.calls[0].url);
  assert.equal(url.pathname, '/v1/usage');
  assert.equal(url.searchParams.get('start_time'), String(1_800_000_000 - 30 * 24 * 3600));
  assert.equal(url.searchParams.get('bucket'), 'day');
  assert.equal(url.searchParams.get('group_by'), 'modality');
});

// ---------------------------------------------------------------------------
// LiveBackend — the full sign flow with a mocked API
// ---------------------------------------------------------------------------
test('LiveBackend.readSigns: upload → check → IRIS 5 → transcript → SRT', async () => {
  const fetchImpl = makeFetch([
    jsonResponse(201, { id: 'file_1', object: 'file', status: 'processing', bytes: 10 }, { 'request-id': 'req_u' }),
    jsonResponse(200, { id: 'file_1', object: 'file', status: 'ready', duration_sec: 9.4 }, { 'request-id': 'req_f' }),
    jsonResponse(202, { id: 'slrtx_1', object: 'sign.translation', status: 'queued', model: 'iris.5.glance' }, { 'request-id': 'req_t' }),
    jsonResponse(200, { id: 'slrtx_1', status: 'in_progress' }, { 'request-id': 'req_g1' }),
    jsonResponse(
      200,
      {
        id: 'slrtx_1',
        status: 'completed',
        model: 'iris.5.glance',
        text: 'Thank you for the package, Grandma. I will call you tonight.',
        confidence: 0.74,
        segments: [
          { id: 'seg_demo_t1', start: 0, end: 3.1, text: 'Thank you for the package, Grandma.' },
          { id: 'seg_demo_t3', start: 6.4, end: 9.4, text: 'I will call you tonight.' },
        ],
        caption_file: { file_id: 'file_srt', url: 'https://cdn.example/captions.srt', expires_at: 123 },
        usage: { input_seconds: 9.4 },
      },
      { 'request-id': 'req_g2' },
    ),
  ]);
  const client = newClient(fetchImpl);
  const backend = new LiveBackend(client, { model: 'iris.5.glance', avatar: 'v2-subject-2', voice: 'default-female' });
  const events = [];
  const res = await backend.readSigns({
    source: { blob: new Blob(['x']), filename: 'mina-sign.webm' },
    onStep: (id, phase, data) => events.push({ id, phase, data }),
  });

  assert.equal(res.simulated, false);
  assert.equal(res.text, 'Thank you for the package, Grandma. I will call you tonight.');
  assert.equal(res.segments.length, 2);
  assert.equal(res.confidence, 0.74);
  assert.equal(res.translationId, 'slrtx_1');
  assert.equal(res.captionFileUrl, 'https://cdn.example/captions.srt');
  assert.equal(res.usage.inputSeconds, 9.4);
  assert.ok(res.srt.includes('00:00:06,400 --> 00:00:09,400'));
  assert.equal(backend.isLive, true);

  const done = events.filter((e) => e.phase === 'done');
  assert.deepEqual(done.map((e) => e.id), ['upload', 'verify', 'translate', 'result']);
  assert.equal(done[0].data.endpoint, '/v1/files');
  assert.equal(done[0].data.status, 201);
  assert.equal(done[0].data.requestId, 'req_u');
  assert.equal(done[2].data.endpoint, '/v1/sign/translations');
  assert.match(done[2].data.detail, /iris\.5\.glance/);
  assert.equal(done[3].data.requestId, 'req_g2');
  assert.equal(events.some((e) => e.phase === 'progress' && e.data.detail === 'status: in_progress'), true);
  assert.equal(fetchImpl.remaining(), 0);
});

test('LiveBackend.readSigns surfaces a rejected file as ApiError', async () => {
  const fetchImpl = makeFetch([
    jsonResponse(201, { id: 'file_bad', status: 'processing' }),
    jsonResponse(200, { id: 'file_bad', status: 'rejected', error: { type: 'invalid_request_error', code: 'unsupported_media', message: 'Unsupported media.' } }),
  ]);
  const client = newClient(fetchImpl);
  const backend = new LiveBackend(client);
  await assert.rejects(
    () => backend.readSigns({ source: { blob: new Blob(['x']), filename: 'bad.xyz' } }),
    (err) => err instanceof ApiError && err.code === 'unsupported_media' && err.message === 'Unsupported media.',
  );
});

test('LiveBackend.transcribeVoice wraps ASR in the same step protocol', async () => {
  const fetchImpl = makeFetch([
    jsonResponse(201, { id: 'file_v', status: 'processing' }),
    jsonResponse(200, { id: 'file_v', status: 'ready', duration_sec: 8.6 }),
    jsonResponse(202, { id: 'asrtx_1', status: 'queued' }),
    jsonResponse(200, {
      id: 'asrtx_1',
      status: 'completed',
      text: 'Hey Mina, it is Grandma. Are you free for lunch on Saturday?',
      segments: [
        { id: 'a1', start: 0, end: 2.4, text: 'Hey Mina, it is Grandma.' },
        { id: 'a2', start: 2.4, end: 5.8, text: 'Are you free for lunch on Saturday?' },
      ],
      usage: { input_seconds: 8.6 },
    }),
  ]);
  const client = newClient(fetchImpl);
  const backend = new LiveBackend(client);
  const done = [];
  const res = await backend.transcribeVoice({
    source: { blob: new Blob(['voice']), filename: 'grandma-voice.webm' },
    onStep: (id, phase) => phase === 'done' && done.push(id),
  });
  assert.deepEqual(done, ['upload', 'verify', 'transcribe', 'result']);
  assert.equal(res.transcriptionId, 'asrtx_1');
  assert.equal(res.segments.length, 2);
  assert.equal(res.durationSec, 8.6);
  assert.equal(fetchImpl.calls[1].url, `${API_BASE}/files/file_v`);
});

test('LiveBackend.makeAvatarVideo polls the generation and returns the video', async () => {
  const fetchImpl = makeFetch([
    jsonResponse(202, { id: 'slggen_1', object: 'sign.generation', status: 'queued', model: 'slg.3.md' }),
    jsonResponse(200, { id: 'slggen_1', status: 'in_progress' }),
    jsonResponse(200, {
      id: 'slggen_1',
      status: 'completed',
      avatar: 'v2-subject-2',
      output: { file_id: 'file_out', url: 'https://cdn.example/slggen_1.mp4', expires_at: 999, mime_type: 'video/mp4', duration_sec: 6.2 },
      segments: [{ id: 'gs1', start: 0, end: 6.2, text: 'Sunday at noon works for me.' }],
      usage: { input_seconds: 6.2 },
    }),
  ]);
  const client = newClient(fetchImpl);
  const backend = new LiveBackend(client, { avatar: 'v2-subject-2' });
  const done = [];
  const res = await backend.makeAvatarVideo({
    text: 'Sunday at noon works for me.',
    onStep: (id, phase, data) => phase === 'done' && done.push([id, data.endpoint, data.status]),
  });
  assert.deepEqual(done, [
    ['generate', '/v1/sign/generations', 202],
    ['render', '/v1/sign/generations/slggen_1', 200],
  ]);
  assert.equal(res.videoUrl, 'https://cdn.example/slggen_1.mp4');
  assert.equal(res.durationSec, 6.2);
  assert.equal(res.generationId, 'slggen_1');
  assert.equal(res.avatar, 'v2-subject-2');
  assert.equal(res.expiresAt, 999);
  assert.equal(res.usage.inputSeconds, 6.2);
  assert.equal(res.segments.length, 1);
  // create request body carries our defaults
  const body = JSON.parse(fetchImpl.calls[0].body);
  assert.equal(body.model, 'slg.3.md');
  assert.equal(body.avatar, 'v2-subject-2');
  assert.equal(body.size, '720p');
  assert.equal(body.background, 'solid');
  assert.equal(body.background_color, '#F6EEE2');
});

test('LiveBackend.refreshGeneration fetches a fresh short-lived url', async () => {
  const fetchImpl = makeFetch([
    jsonResponse(200, {
      id: 'slggen_1',
      status: 'completed',
      output: { url: 'https://cdn.example/fresh.mp4', expires_at: 1000, duration_sec: 6.2 },
      segments: [{ id: 'gs1', start: 0, end: 6.2, text: 'Hi' }],
    }),
  ]);
  const backend = new LiveBackend(newClient(fetchImpl));
  const res = await backend.refreshGeneration('slggen_1');
  assert.equal(res.videoUrl, 'https://cdn.example/fresh.mp4');
  assert.equal(res.expiresAt, 1000);
  assert.equal(res.durationSec, 6.2);
});

test('LiveBackend.speak returns a playable object URL and rateSegment posts feedback', async () => {
  const mp3 = new Uint8Array([0x49, 0x44, 0x33, 9, 9]);
  const fetchImpl = makeFetch([
    new Response(mp3, { status: 200, headers: { 'content-type': 'audio/mpeg' } }),
    jsonResponse(201, { id: 'fb_9', object: 'feedback', segment_id: 'seg_1', created_at: 1 }),
  ]);
  const backend = new LiveBackend(newClient(fetchImpl), { voice: 'default-female' });
  const spoken = await backend.speak({ text: 'Hello Grandma.' });
  assert.equal(spoken.kind, 'audio');
  assert.equal(spoken.simulated, false);
  assert.ok(spoken.url.startsWith('blob:'));
  assert.equal(spoken.size, 5);

  const fb = await backend.rateSegment({ segmentId: 'seg_1', rating: 'good' });
  assert.deepEqual(fb, { ok: true, feedbackId: 'fb_9', simulated: false });
});

test('LiveBackend.getUsageSummary aggregates the usage report', async () => {
  const fetchImpl = makeFetch([
    jsonResponse(200, {
      object: 'usage_report',
      quota: { period: 'rolling_30d', input_seconds: { limit_seconds: 36000, used_seconds: 123 } },
      data: [
        { modality: 'slr', line: 'slr', input_seconds: 20, credits: 0.1, requests: 2 },
        { modality: 'slg', line: 'slg', input_seconds: 15, credits: 0.4, requests: 1 },
        { modality: 'tts', line: 'tts', input_seconds: 10, credits: 0.02, requests: 1 },
      ],
    }),
  ]);
  const backend = new LiveBackend(newClient(fetchImpl));
  const sum = await backend.getUsageSummary();
  assert.equal(sum.inputSeconds, 45);
  assert.ok(Math.abs(sum.credits - 0.52) < 1e-9);
  assert.equal(sum.requests, 4);
  assert.deepEqual(sum.lines, { slr: 0.1, slg: 0.4, tts: 0.02 });
  assert.equal(sum.quota.input_seconds.used_seconds, 123);
});
