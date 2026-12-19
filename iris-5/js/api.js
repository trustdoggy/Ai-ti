// Sign-Speak API client + live backend.
// Endpoint paths, request fields and error codes follow docs.sign-speak.com
// (OpenAPI 3.2 spec saved at docs/sign-speak-openapi.json, read 2026-12-19).

import { API_BASE, PROXY_BASE, MODELS, AVATAR_BACKGROUND } from './config.js';
import { normalizeSegments, segmentsToText, toSrt, segmentsDuration } from './captions.js';

export class ApiError extends Error {
  constructor(message, { status = 0, code = 'error', type = '', param = null, requestId = null, retryAfter = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.type = type;
    this.param = param;
    this.requestId = requestId;
    this.retryAfter = retryAfter;
  }
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function defaultUuid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

const TERMINAL = new Set(['completed', 'failed', 'canceled']);

/**
 * Thin client for https://api.sign-speak.com/v1.
 * - `proxy: true` sends requests to the same-origin proxy (server.mjs), which
 *   adds the secret key server-side; `apiKey` is then unused.
 * - Otherwise the key is sent as `Authorization: Bearer <key>` (the API answers
 *   CORS from any origin; a publishable key s8k_pk_… is the right fit for a
 *   browser).
 */
export class SignSpeakClient {
  constructor({
    apiKey = '',
    proxy = false,
    baseUrl,
    fetchImpl,
    sleep = defaultSleep,
    onCall = () => {},
    pollMs = 1200,
    maxPollMs = 4000,
    timeoutMs = 300000,
    now = () => Date.now(),
    randomUUID = defaultUuid,
  } = {}) {
    this.apiKey = apiKey || '';
    this.proxy = proxy;
    this.baseUrl = (baseUrl || (proxy ? PROXY_BASE : API_BASE)).replace(/\/+$/, '');
    this.fetchImpl = fetchImpl || ((...args) => globalThis.fetch(...args));
    this.sleep = sleep;
    this.onCall = onCall;
    this.pollMs = pollMs;
    this.maxPollMs = maxPollMs;
    this.timeoutMs = timeoutMs;
    this.now = now;
    this.randomUUID = randomUUID;
    this.calls = [];
  }

  get lastCall() {
    return this.calls[this.calls.length - 1] || null;
  }

  _url(path, query) {
    let url = `${this.baseUrl}${path}`;
    if (query) {
      const qs = new URLSearchParams();
      for (const [key, value] of Object.entries(query)) {
        if (value === undefined || value === null) continue;
        if (Array.isArray(value)) value.forEach((v) => qs.append(key, String(v)));
        else qs.append(key, String(value));
      }
      const s = qs.toString();
      if (s) url += `?${s}`;
    }
    return url;
  }

  async request(method, path, { json, body, headers = {}, query, responseType = 'json', auth = true } = {}) {
    const url = this._url(path, query);
    const finalHeaders = { ...headers };
    if (auth && !this.proxy && this.apiKey) finalHeaders.Authorization = `Bearer ${this.apiKey}`;
    let payload = body;
    if (json !== undefined) {
      finalHeaders['Content-Type'] = 'application/json';
      payload = JSON.stringify(json);
    }
    const started = this.now();
    let res;
    try {
      res = await this.fetchImpl(url, { method, headers: finalHeaders, body: payload });
    } catch (err) {
      const ms = this.now() - started;
      this._log({ method, path, status: 0, ms, requestId: null, error: String(err?.message || err) });
      throw new ApiError('Could not reach the Sign-Speak API. Check your connection and try again.', { status: 0, code: 'network_error' });
    }
    const ms = this.now() - started;
    const requestId = res.headers?.get ? res.headers.get('request-id') : null;
    this._log({ method, path, status: res.status, ms, requestId });

    if (!res.ok) {
      let parsed = null;
      let raw = '';
      try {
        raw = await res.text();
        parsed = raw ? JSON.parse(raw) : null;
      } catch {
        parsed = null;
      }
      const e = parsed?.error || {};
      const retryAfter = res.headers?.get ? res.headers.get('retry-after') : null;
      throw new ApiError(e.message || `Sign-Speak API error (HTTP ${res.status})`, {
        status: res.status,
        code: e.code || `http_${res.status}`,
        type: e.type || '',
        param: e.param ?? null,
        requestId: parsed?.request_id || requestId,
        retryAfter: retryAfter ? Number(retryAfter) : null,
      });
    }

    if (responseType === 'blob') return res.blob();
    const text = await res.text();
    if (!text) return {};
    try {
      return JSON.parse(text);
    } catch {
      throw new ApiError('Sign-Speak returned a response that is not JSON.', { status: res.status, code: 'bad_response', requestId });
    }
  }

  _log(entry) {
    const record = { ...entry, at: this.now() };
    this.calls.push(record);
    if (this.calls.length > 500) this.calls.shift();
    try {
      this.onCall(record);
    } catch {
      /* logging must never break a request */
    }
  }

  get(path, opts) {
    return this.request('GET', path, opts);
  }

  post(path, opts) {
    return this.request('POST', path, opts);
  }

  // ----- Files -------------------------------------------------------------

  /** Upload media. `purpose` must come before `file` (the API refuses file-first parts). */
  uploadFile(blob, filename = 'clip.webm') {
    const form = new FormData();
    form.append('purpose', 'input');
    form.append('file', blob, filename);
    return this.request('POST', '/files', { body: form });
  }

  getFile(fileId) {
    return this.get(`/files/${encodeURIComponent(fileId)}`);
  }

  async waitForFile(fileId, { onUpdate, timeoutMs = this.timeoutMs } = {}) {
    return this._poll(() => this.getFile(fileId), {
      isDone: (f) => f.status !== 'processing',
      onUpdate,
      timeoutMs,
      timeoutMessage: 'Timed out waiting for Sign-Speak to check the file.',
    });
  }

  // ----- Sign language recognition (IRIS 5) --------------------------------

  createTranslation({ fileId, model, responseFormat = 'srt', hint, idempotencyKey } = {}) {
    const json = { model, input: { file_id: fileId }, response_format: responseFormat };
    if (hint) json.hint = hint;
    return this.post('/sign/translations', {
      json,
      headers: { 'Idempotency-Key': idempotencyKey || this.randomUUID() },
    });
  }

  getTranslation(id) {
    return this.get(`/sign/translations/${encodeURIComponent(id)}`);
  }

  async waitForTranslation(id, { onUpdate, timeoutMs = this.timeoutMs } = {}) {
    return this._poll(() => this.getTranslation(id), {
      isDone: (t) => TERMINAL.has(t.status),
      onUpdate,
      timeoutMs,
      timeoutMessage: 'Timed out waiting for the IRIS 5 translation.',
    });
  }

  cancelTranslation(id) {
    return this.post(`/sign/translations/${encodeURIComponent(id)}/cancel`);
  }

  // ----- Speech to text ----------------------------------------------------

  createTranscription({ fileId, model = MODELS.asr, responseFormat = 'json', hint, idempotencyKey } = {}) {
    const json = { model, input: { file_id: fileId }, response_format: responseFormat };
    if (hint) json.hint = hint;
    return this.post('/audio/transcriptions', {
      json,
      headers: { 'Idempotency-Key': idempotencyKey || this.randomUUID() },
    });
  }

  getTranscription(id) {
    return this.get(`/audio/transcriptions/${encodeURIComponent(id)}`);
  }

  async waitForTranscription(id, { onUpdate, timeoutMs = this.timeoutMs } = {}) {
    return this._poll(() => this.getTranscription(id), {
      isDone: (t) => TERMINAL.has(t.status),
      onUpdate,
      timeoutMs,
      timeoutMessage: 'Timed out waiting for the speech transcription.',
    });
  }

  cancelTranscription(id) {
    return this.post(`/audio/transcriptions/${encodeURIComponent(id)}/cancel`);
  }

  // ----- Signing avatar video ---------------------------------------------

  createGeneration({
    text,
    segments,
    avatar,
    model = MODELS.slg,
    size = '720p',
    background,
    backgroundColor,
    idempotencyKey,
  } = {}) {
    const input = Array.isArray(segments) && segments.length
      ? { segments: segments.map((s) => ({ start: s.start, end: s.end, text: s.text })) }
      : { text };
    const json = { model, input, avatar, size };
    if (background) json.background = background;
    if (background === 'solid' && backgroundColor) json.background_color = backgroundColor;
    return this.post('/sign/generations', {
      json,
      headers: { 'Idempotency-Key': idempotencyKey || this.randomUUID() },
    });
  }

  getGeneration(id) {
    return this.get(`/sign/generations/${encodeURIComponent(id)}`);
  }

  async waitForGeneration(id, { onUpdate, timeoutMs = this.timeoutMs } = {}) {
    return this._poll(() => this.getGeneration(id), {
      isDone: (g) => TERMINAL.has(g.status),
      onUpdate,
      timeoutMs,
      timeoutMessage: 'Timed out waiting for the signing avatar video.',
    });
  }

  cancelGeneration(id) {
    return this.post(`/sign/generations/${encodeURIComponent(id)}/cancel`);
  }

  // ----- Text to speech (synchronous: returns an MP3 Blob) ------------------

  synthesizeSpeech({ text, voice = 'default-female', model = MODELS.tts, language } = {}) {
    const json = { model, input: text, voice };
    if (language) json.language = language;
    return this.post('/audio/speech', { json, responseType: 'blob' });
  }

  // ----- Account helpers ---------------------------------------------------

  listModels(query) {
    return this.get('/models', { query });
  }

  listAvatars() {
    return this.get('/avatars');
  }

  getUsage({ startTime, endTime, bucket = 'day', groupBy = ['modality'] } = {}) {
    const start = startTime ?? Math.floor(this.now() / 1000) - 30 * 24 * 3600;
    return this.get('/usage', { query: { start_time: start, end_time: endTime, bucket, group_by: groupBy } });
  }

  sendFeedback({ segmentId, rating, correction, comment } = {}) {
    const json = { segment_id: segmentId, rating };
    if (correction) json.correction = correction;
    if (comment) json.comment = comment;
    return this.post('/feedback', { json });
  }

  async _poll(fetchFn, { isDone, onUpdate, timeoutMs, timeoutMessage }) {
    const deadline = this.now() + timeoutMs;
    let interval = this.pollMs;
    for (;;) {
      const value = await fetchFn();
      if (onUpdate) onUpdate(value);
      if (isDone(value)) return value;
      if (this.now() > deadline) {
        throw new ApiError(timeoutMessage, { status: 0, code: 'timeout' });
      }
      await this.sleep(interval);
      interval = Math.min(Math.round(interval * 1.4), this.maxPollMs);
    }
  }
}

/**
 * LiveBackend — the same step-based interface as DemoBackend, backed by the real
 * Sign-Speak API. Every flow reports progress through onStep(stepId, phase, data)
 * so the UI can show which endpoint is running and how long it took.
 */
export class LiveBackend {
  constructor(client, { model = 'iris.5.glance', avatar = 'v2-subject-2', voice = 'default-female', background = AVATAR_BACKGROUND } = {}) {
    this.client = client;
    this.mode = 'live';
    this.isLive = true;
    this.defaults = { model, avatar, voice, background };
  }

  setDefaults(partial = {}) {
    this.defaults = { ...this.defaults, ...partial };
  }

  _done(onStep, id, extra = {}) {
    const call = this.client.lastCall || {};
    onStep(id, 'done', {
      method: call.method,
      endpoint: `/v1${call.path}`,
      status: call.status,
      ms: call.ms,
      requestId: call.requestId || null,
      ...extra,
    });
  }

  async readSigns({ source, model = this.defaults.model, onStep = () => {} } = {}) {
    const c = this.client;

    onStep('upload', 'start');
    const file = await c.uploadFile(source.blob, source.filename || 'clip.webm');
    this._done(onStep, 'upload', { detail: `file ${file.id} · ${file.status}` });

    onStep('verify', 'start');
    const ready = await c.waitForFile(file.id, {
      onUpdate: (f) => onStep('verify', 'progress', { detail: `status: ${f.status}` }),
    });
    this._done(onStep, 'verify', { detail: `status: ${ready.status}${ready.duration_sec ? ` · ${ready.duration_sec} s` : ''}` });
    if (ready.status === 'rejected') {
      throw new ApiError(ready.error?.message || 'Sign-Speak could not read this video file.', {
        code: ready.error?.code || 'file_rejected',
        type: ready.error?.type,
      });
    }

    onStep('translate', 'start');
    const job = await c.createTranslation({ fileId: file.id, model, responseFormat: 'srt' });
    this._done(onStep, 'translate', { detail: `id ${job.id} · model ${model}` });

    onStep('result', 'start');
    const done = await c.waitForTranslation(job.id, {
      onUpdate: (t) => onStep('result', 'progress', { detail: `status: ${t.status}` }),
    });
    if (done.status !== 'completed') {
      throw new ApiError(done.error?.message || `The translation ended as ${done.status}.`, { code: done.error?.code || done.status });
    }
    this._done(onStep, 'result', { detail: `status: completed · ${(done.segments || []).length} segments` });

    const segments = normalizeSegments(done.segments);
    const durationSec = ready.duration_sec ?? segmentsDuration(segments);
    return {
      text: done.text || segmentsToText(segments),
      segments,
      confidence: done.confidence ?? null,
      model: done.model || model,
      durationSec,
      translationId: done.id,
      captionFileUrl: done.caption_file?.url || null,
      srt: toSrt(segments),
      usage: { inputSeconds: done.usage?.input_seconds ?? durationSec },
      simulated: false,
    };
  }

  async speak({ text, voice = this.defaults.voice, onStep = () => {} } = {}) {
    onStep('speak', 'start');
    const blob = await this.client.synthesizeSpeech({ text, voice });
    this._done(onStep, 'speak', { detail: `audio/mpeg · ${blob.size} bytes` });
    return { kind: 'audio', url: URL.createObjectURL(blob), size: blob.size, simulated: false };
  }

  async transcribeVoice({ source, onStep = () => {} } = {}) {
    const c = this.client;

    onStep('upload', 'start');
    const file = await c.uploadFile(source.blob, source.filename || 'voice.webm');
    this._done(onStep, 'upload', { detail: `file ${file.id} · ${file.status}` });

    onStep('verify', 'start');
    const ready = await c.waitForFile(file.id, {
      onUpdate: (f) => onStep('verify', 'progress', { detail: `status: ${f.status}` }),
    });
    this._done(onStep, 'verify', { detail: `status: ${ready.status}` });
    if (ready.status === 'rejected') {
      throw new ApiError(ready.error?.message || 'Sign-Speak could not read this audio file.', {
        code: ready.error?.code || 'file_rejected',
      });
    }

    onStep('transcribe', 'start');
    const job = await c.createTranscription({ fileId: file.id });
    this._done(onStep, 'transcribe', { detail: `id ${job.id} · model ${MODELS.asr}` });

    onStep('result', 'start');
    const done = await c.waitForTranscription(job.id, {
      onUpdate: (t) => onStep('result', 'progress', { detail: `status: ${t.status}` }),
    });
    if (done.status !== 'completed') {
      throw new ApiError(done.error?.message || `The transcription ended as ${done.status}.`, { code: done.error?.code || done.status });
    }
    this._done(onStep, 'result', { detail: `status: completed · ${(done.segments || []).length} segments` });

    const segments = normalizeSegments(done.segments);
    const durationSec = ready.duration_sec ?? segmentsDuration(segments);
    return {
      text: done.text || segmentsToText(segments),
      segments,
      durationSec,
      transcriptionId: done.id,
      usage: { inputSeconds: done.usage?.input_seconds ?? durationSec },
      simulated: false,
    };
  }

  async makeAvatarVideo({
    text,
    segments,
    avatar = this.defaults.avatar,
    background,
    backgroundColor,
    onStep = () => {},
  } = {}) {
    const c = this.client;
    const bg = this.defaults.background || AVATAR_BACKGROUND;

    onStep('generate', 'start');
    const job = await c.createGeneration({
      text,
      segments,
      avatar,
      model: MODELS.slg,
      size: '720p',
      background: background ?? bg.background,
      backgroundColor: backgroundColor ?? bg.backgroundColor,
    });
    this._done(onStep, 'generate', { detail: `id ${job.id} · model ${MODELS.slg} · avatar ${avatar}` });

    onStep('render', 'start');
    const done = await c.waitForGeneration(job.id, {
      onUpdate: (g) => onStep('render', 'progress', { detail: `status: ${g.status}` }),
    });
    if (done.status !== 'completed') {
      throw new ApiError(done.error?.message || `The signing video ended as ${done.status}.`, { code: done.error?.code || done.status });
    }
    this._done(onStep, 'render', { detail: `status: completed · ${(done.output?.duration_sec ?? 0).toFixed(1)} s` });

    return {
      generationId: done.id,
      avatar: done.avatar || avatar,
      segments: normalizeSegments(done.segments),
      durationSec: done.output?.duration_sec ?? 0,
      videoUrl: done.output?.url || null,
      expiresAt: done.output?.expires_at ?? null,
      usage: { inputSeconds: done.usage?.input_seconds ?? done.output?.duration_sec ?? 0 },
      simulated: false,
    };
  }

  /** Download URLs are short-lived; call this to get a fresh one for a stored generation. */
  async refreshGeneration(id) {
    const g = await this.client.getGeneration(id);
    if (g.status !== 'completed') {
      throw new ApiError(`The signing video is ${g.status}.`, { code: g.error?.code || g.status });
    }
    return {
      generationId: g.id,
      videoUrl: g.output?.url || null,
      expiresAt: g.output?.expires_at ?? null,
      durationSec: g.output?.duration_sec ?? 0,
      segments: normalizeSegments(g.segments),
    };
  }

  async rateSegment({ segmentId, rating, correction } = {}) {
    const fb = await this.client.sendFeedback({ segmentId, rating, correction });
    return { ok: true, feedbackId: fb.id, simulated: false };
  }

  async getUsageSummary() {
    const report = await this.client.getUsage({ groupBy: ['modality'] });
    const rows = Array.isArray(report.data) ? report.data : [];
    const totals = rows.reduce(
      (acc, r) => {
        acc.inputSeconds += Number(r.input_seconds) || 0;
        acc.credits += Number(r.credits) || 0;
        acc.requests += Number(r.requests) || 0;
        const line = r.line || r.modality || 'other';
        acc.lines[line] = (acc.lines[line] || 0) + (Number(r.credits) || 0);
        return acc;
      },
      { inputSeconds: 0, credits: 0, requests: 0, lines: {} },
    );
    return {
      inputSeconds: totals.inputSeconds,
      credits: totals.credits,
      requests: totals.requests,
      lines: totals.lines,
      quota: report.quota || null,
    };
  }
}
