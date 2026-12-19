// Handnote — application logic: state, rendering, dialogs and the two flows
// (sign note → IRIS 5 → voice note; voice note → ASR → signing avatar video).

import { APP, LINKS, SLR_MODELS, AVATARS, VOICES } from './config.js';
import { SignSpeakClient, LiveBackend, ApiError } from './api.js';
import { DemoBackend, PEOPLE, THREAD, SIGN_SAMPLES, VOICE_SAMPLES, buildDemoNotes, findSignSample, findVoiceSample } from './demo.js';
import {
  formatClock,
  formatDuration,
  formatNoteTime,
  normalizeSegments,
  toSrt,
  toVtt,
  estimateSegments,
  segmentsDuration,
  wordCount,
} from './captions.js';
import { estimateNoteCost, fmtUsd, fmtCredits } from './cost.js';
import * as store from './store.js';
import { icons, handArt, signerArt } from './icons.js';

// ---------------------------------------------------------------------------
// Element helpers
// ---------------------------------------------------------------------------
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function prefersReducedMotion() {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;
}

// ---------------------------------------------------------------------------
// Flow steps (labels shown in the dialog and in each note's "How this was made")
// ---------------------------------------------------------------------------
const SIGN_STEPS = [
  { id: 'upload', label: 'Upload clip', hint: 'POST /v1/files' },
  { id: 'verify', label: 'Check the media', hint: 'GET /v1/files/{id}' },
  { id: 'translate', label: 'IRIS 5 reads the signs', hint: 'POST /v1/sign/translations' },
  { id: 'result', label: 'Write the English transcript', hint: 'GET /v1/sign/translations/{id}' },
  { id: 'speak', label: 'Make the voice note', hint: 'POST /v1/audio/speech' },
];

const VOICE_STEPS = [
  { id: 'upload', label: 'Upload voice note', hint: 'POST /v1/files' },
  { id: 'verify', label: 'Check the audio', hint: 'GET /v1/files/{id}' },
  { id: 'transcribe', label: 'Speech to text', hint: 'POST /v1/audio/transcriptions' },
  { id: 'result', label: 'Write the transcript', hint: 'GET /v1/audio/transcriptions/{id}' },
  { id: 'generate', label: 'Make the signing video', hint: 'POST /v1/sign/generations' },
  { id: 'render', label: 'Signing video ready', hint: 'GET /v1/sign/generations/{id}' },
];

const VOICE_TEXT_STEPS = VOICE_STEPS.filter((s) => s.id === 'generate' || s.id === 'render');

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const state = {
  settings: store.loadSettings(window.localStorage, window.sessionStorage),
  notes: [],
  backend: null,
  backendKind: 'demo', // 'demo' | 'live-browser' | 'live-server'
  serverConfig: { live: false, keySource: null },
  activity: [],
  accountUsage: null,
  busy: false,
  playback: { noteId: null, segId: null, timers: [], playing: false, raf: 0 },
  audio: null,
  sign: null,
  reply: null,
  fast: false,
};

// ---------------------------------------------------------------------------
// Backend selection
// ---------------------------------------------------------------------------
async function detectServer() {
  // A static host (GitHub Pages) has no /api/config — skip the request there so
  // the console stays clean. server.mjs answers /api/config on any other host.
  const host = window.location.hostname || '';
  if (host.endsWith('github.io') || window.location.protocol === 'file:') {
    return { live: false, keySource: null };
  }
  try {
    const res = await fetch('/api/config', { cache: 'no-store' });
    if (!res.ok) return { live: false, keySource: null };
    const data = await res.json();
    return { live: !!data.live, keySource: data.keySource || null };
  } catch {
    return { live: false, keySource: null };
  }
}

function demoDelayList() {
  return state.fast ? [15, 15, 25, 15, 15] : undefined;
}

function recordCall(entry) {
  state.activity.push(entry);
  if (state.activity.length > 200) state.activity.shift();
  renderActivity();
}

function buildBackend() {
  const s = state.settings;
  if (s.mode === 'live' && state.serverConfig.live) {
    state.backendKind = 'live-server';
    const client = new SignSpeakClient({ proxy: true, onCall: recordCall });
    state.backend = new LiveBackend(client, { model: s.model, avatar: s.avatar, voice: s.voice });
  } else if (s.mode === 'live' && s.apiKey) {
    state.backendKind = 'live-browser';
    const client = new SignSpeakClient({ apiKey: s.apiKey, onCall: recordCall });
    state.backend = new LiveBackend(client, { model: s.model, avatar: s.avatar, voice: s.voice });
  } else {
    state.backendKind = 'demo';
    state.backend = new DemoBackend({ delayMs: demoDelayList() });
  }
  updateModeUI();
}

function updateModeUI() {
  const badge = $('#mode-badge');
  const live = state.backendKind !== 'demo';
  badge.className = `badge ${live ? 'badge-live' : 'badge-demo'}`;
  badge.textContent = live
    ? state.backendKind === 'live-server'
      ? 'Live · Sign-Speak (server key)'
      : 'Live · Sign-Speak'
    : 'Demo mode · simulated';

  $('#hood-mode-text').textContent = live
    ? state.backendKind === 'live-server'
      ? 'Live mode via the Handnote server: every note below shows the real Sign-Speak requests it made (method, endpoint, status, request id, timing).'
      : 'Live mode: every note below shows the real Sign-Speak requests it made (method, endpoint, status, request id, timing).'
    : 'Demo mode: the steps and timings below are simulated samples. Connect Sign-Speak to run the real API and see real request ids.';

  $('#composer-hint').textContent = live
    ? 'Live: notes go to the Sign-Speak API with your key. Signing clips are uploaded to Sign-Speak and kept for 30 days there.'
    : 'No key needed — this demo replays sample notes and simulates every step. Connect Sign-Speak to run the real API.';

  const btn = $('#btn-connect');
  btn.textContent = live ? 'Sign-Speak connected' : 'Connect Sign-Speak';
  const demoToggle = $('#btn-connect-demo');
  if (demoToggle) demoToggle.hidden = !live;
}

// ---------------------------------------------------------------------------
// Rendering: people & notes
// ---------------------------------------------------------------------------
function renderPeople() {
  $('#people-list').innerHTML = Object.values(PEOPLE)
    .map(
      (p) => `<li class="person">
        <span class="avatar" style="--who:${esc(p.color)}" aria-hidden="true">${esc(p.initials)}</span>
        <span><span class="person-name">${esc(p.name)}</span><span class="person-role">${esc(p.blurb)} · ${esc(p.roleLabel)}</span></span>
      </li>`,
    )
    .join('');
  $('#thread-title').textContent = THREAD.title;
  $('#thread-sub').textContent = THREAD.subtitle;
}

function estimateForNote(note) {
  const slrModel = /^iris\./.test(note.model || '') ? note.model : 'iris.5.glance';
  return estimateNoteCost({
    slrSeconds: note.usage?.slrSeconds || 0,
    slrModel,
    ttsSeconds: note.usage?.ttsSeconds || 0,
    asrSeconds: note.usage?.asrSeconds || 0,
    slgSeconds: note.usage?.slgSeconds || 0,
  });
}

function traceTable(trace) {
  const rows = (trace || [])
    .map(
      (t) => `<tr>
        <th scope="row">${esc(t.label)}</th>
        <td><code>${esc(`${t.method || ''} ${t.endpoint || ''}`.trim())}</code>${t.detail ? `<div class="muted">${esc(t.detail)}</div>` : ''}</td>
        <td>${esc(t.status ?? '')}</td>
        <td>${t.ms != null ? esc(`${t.ms} ms`) : ''}</td>
        <td><code>${esc(t.requestId || '—')}</code></td>
      </tr>`,
    )
    .join('');
  return `<div class="table-wrap"><table class="trace-table">
      <caption class="sr-only">Sign-Speak API requests for this note</caption>
      <thead><tr><th scope="col">Step</th><th scope="col">Request</th><th scope="col">Status</th><th scope="col">Time</th><th scope="col">Request id</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
}

function segmentsMarkup(note) {
  return note.segments
    .map(
      (s) => `<li><button type="button" class="seg" data-action="segment" data-note-id="${esc(note.id)}" data-seg-id="${esc(s.id)}" data-start="${esc(s.start)}" data-end="${esc(s.end)}">
          <span class="seg-time">${esc(formatClock(s.start))}</span>
          <span class="seg-text">${esc(s.text)}</span>
        </button></li>`,
    )
    .join('');
}

function demoStageMarkup(note) {
  const isVoice = note.kind === 'voice';
  const total = note.durationSec ?? segmentsDuration(note.segments);
  const first = note.segments[0]?.text ?? note.text;
  return `<div class="stage ${isVoice ? 'stage-avatar' : ''}" data-stage data-note-id="${esc(note.id)}">
      <span class="stage-badge">${isVoice ? 'DEMO · avatar preview' : 'DEMO CLIP · simulated'}</span>
      <span class="stage-duration">${esc(formatDuration(total))}</span>
      <div class="stage-art" aria-hidden="true">${isVoice ? signerArt() : handArt(92)}</div>
      <p class="stage-caption" data-caption>${esc(first)}</p>
      <button class="stage-play" type="button" data-action="play" data-note-id="${esc(note.id)}" aria-label="Play demo ${isVoice ? 'avatar preview' : 'clip'}">${icons.play}</button>
      <div class="stage-progress" aria-hidden="true"><span data-progress></span></div>
    </div>
    <p class="media-note">${isVoice ? 'Demo preview: live mode renders a Sign-Speak signing avatar video (slg.3.md).' : 'Demo clip: the transcript below is a simulated sample.'}</p>`;
}

function mediaMarkup(note) {
  if (note.videoUrl) {
    return `<video class="stage-video" controls playsinline preload="metadata" data-note-video="${esc(note.id)}" src="${esc(note.videoUrl)}"></video>
      <p class="media-note">Signing avatar video · ${esc(note.avatar || 'v2-subject-2')} · ${esc(formatDuration(note.durationSec || segmentsDuration(note.segments)))} · slg.3.md</p>`;
  }
  if (note.clipUrl) {
    return `<video class="stage-video" controls playsinline preload="metadata" data-clip-note="${esc(note.id)}" src="${esc(note.clipUrl)}"></video>
      <p class="media-note">${note.demo ? 'Your clip (kept in this tab only) · transcript below is a simulated sample.' : 'Your clip · transcript by IRIS 5.'}</p>`;
  }
  if (note.demo) return demoStageMarkup(note);
  if (note.mediaExpired && note.generationId) {
    return `<div class="stage-preview">
        <div class="stage stage-avatar is-static"><div class="stage-art" aria-hidden="true">${signerArt()}</div></div>
        <p class="media-note">The signing video link was short-lived and has expired after reload.</p>
        <button class="act" type="button" data-action="refresh" data-note-id="${esc(note.id)}">${icons.refresh} Refresh signing video</button>
      </div>`;
  }
  return `<div class="stage-preview">
      <div class="stage is-static"><div class="stage-art" aria-hidden="true">${note.kind === 'sign' ? handArt(72) : signerArt()}</div></div>
      <p class="media-note">${note.kind === 'sign' ? 'The original clip stays on the device and is not kept after you close this tab. The transcript is saved.' : 'The video link was not kept for this note.'}</p>
    </div>`;
}

function noteCard(note) {
  const person = PEOPLE[note.authorId] || PEOPLE.mina;
  const isSign = note.kind === 'sign';
  const time = formatNoteTime(note.createdAt);
  const cost = estimateForNote(note);
  const total = note.durationSec ?? segmentsDuration(note.segments);
  const conf = note.confidence != null ? ` · confidence ${Number(note.confidence).toFixed(2)}` : '';
  const modelLabel = isSign ? `IRIS 5 · ${esc(note.model || 'iris.5.glance')}` : `AVATAR · ${esc(note.avatar || 'v2-subject-2')}`;
  const titleId = `note-h-${esc(note.id)}`;

  const actions = [];
  if (isSign) {
    actions.push(`<button class="act" type="button" data-action="listen" data-note-id="${esc(note.id)}">${icons.volume} Listen (voice)</button>`);
  }
  actions.push(`<button class="act" type="button" data-action="srt" data-note-id="${esc(note.id)}">${icons.download} Download .srt</button>`);
  actions.push(`<button class="act" type="button" data-action="copy" data-note-id="${esc(note.id)}">${icons.copy} Copy text</button>`);

  const segOptions = note.segments
    .map((s, i) => `<option value="${esc(s.id)}">${i + 1}. ${esc(formatClock(s.start))} — ${esc(s.text.slice(0, 60))}</option>`)
    .join('');

  return `<li class="thread-item" id="note-li-${esc(note.id)}">
    <article class="note ${isSign ? 'note-sign' : 'note-voice'}" data-note-id="${esc(note.id)}" aria-labelledby="${titleId}">
      <header class="note-head">
        <span class="avatar" style="--who:${esc(person.color)}" aria-hidden="true">${esc(person.initials)}</span>
        <div class="note-who">
          <h2 class="note-author" id="${titleId}">${esc(person.name)}<span class="note-dir">${isSign ? 'signs ASL' : 'speaks'}</span></h2>
          <p class="note-sub">${esc(person.blurb)} · <span class="note-time">${esc(time)}</span> · ${esc(formatDuration(total))}</p>
        </div>
        <span class="chip">${isSign ? 'SIGN → TEXT' : 'VOICE → SIGN'} · ${modelLabel}</span>
      </header>
      <div class="note-body">
        <div class="media">${mediaMarkup(note)}</div>
        <div class="content">
          <h3 class="label">Transcript <span class="muted">· ${wordCount(note.text)} words${conf}</span></h3>
          <ol class="segments" data-segments>${segmentsMarkup(note)}</ol>
          <div class="note-actions">${actions.join('')}</div>
          <details class="trace">
            <summary>How this was made</summary>
            ${traceTable(note.trace)}
            <p class="trace-meta">Estimated cost: <strong>${esc(fmtUsd(cost.usd))}</strong> · ${esc(fmtCredits(cost.credits))} at list rates${note.demo ? ' · Simulated demo note — no request was sent.' : ''}</p>
            ${note.ttsError ? `<p class="trace-meta">Voice note could not be made: ${esc(note.ttsError)}</p>` : ''}
          </details>
          <details class="fixbox">
            <summary>Help IRIS 5: rate or correct a line</summary>
            <form class="feedback-form" data-feedback-form data-note-id="${esc(note.id)}">
              <label>Transcript line
                <select name="segment">${segOptions}</select>
              </label>
              <div class="feedback-row" role="radiogroup" aria-label="Rating for the chosen line">
                <label class="radio"><input type="radio" name="rating" value="good" checked> Good</label>
                <label class="radio"><input type="radio" name="rating" value="bad"> Needs a fix</label>
              </div>
              <label>Correction (optional)
                <input type="text" name="correction" maxlength="200" placeholder="What should IRIS 5 have written?">
              </label>
              <button class="act" type="submit">${icons.thumbUp} Send feedback</button>
              <p class="feedback-status" role="status"></p>
            </form>
          </details>
        </div>
      </div>
    </article>
  </li>`;
}

function cardEl(noteId) {
  return document.querySelector(`article.note[data-note-id="${noteId}"]`);
}

function getNote(noteId) {
  return state.notes.find((n) => n.id === noteId) || null;
}

function renderThread() {
  stopDemoPlayback();
  const thread = $('#thread');
  thread.innerHTML = state.notes.map(noteCard).join('');
  $('#thread-empty').hidden = state.notes.length > 0;
  enhanceMedia();
}

/** Add caption tracks to every real <video> (avatar videos and recorded clips). */
function enhanceMedia() {
  const attach = (video, note) => {
    const segs = normalizeSegments(note.segments);
    if (segs.length && !video.querySelector('track')) {
      const url = URL.createObjectURL(new Blob([toVtt(segs)], { type: 'text/vtt' }));
      const track = document.createElement('track');
      track.kind = 'captions';
      track.label = 'English';
      track.srclang = 'en';
      track.default = true;
      track.src = url;
      video.appendChild(track);
      const show = () => {
        try {
          if (track.track) track.track.mode = 'showing';
        } catch {
          /* some browsers need the track data first */
        }
      };
      video.addEventListener('loadedmetadata', show, { once: true });
      if (video.readyState >= 1) show();
    }
    video.addEventListener('timeupdate', () => {
      const t = video.currentTime;
      const seg = segs.find((s) => t >= s.start && t <= s.end + 0.05);
      if (seg) markActiveSegment(video.closest('article.note'), seg.id);
    });
  };
  $$('video[data-note-video]').forEach((v) => {
    const note = getNote(v.dataset.noteVideo);
    if (note) attach(v, note);
  });
  $$('video[data-clip-note]').forEach((v) => {
    const note = getNote(v.dataset.clipNote);
    if (note) attach(v, note);
  });
}

function markActiveSegment(card, segId) {
  if (!card) return;
  $$('.seg', card).forEach((b) => b.classList.toggle('is-active', b.dataset.segId === segId));
}

function renderActivity() {
  const rows = state.activity.slice(-12).reverse();
  $('#activity-body').innerHTML = rows
    .map(
      (a) => `<tr>
        <td><code>${esc(a.method)}</code></td>
        <td><code>${esc(a.path)}</code></td>
        <td>${a.status ? esc(String(a.status)) : 'error'}</td>
        <td>${a.ms != null ? esc(`${a.ms} ms`) : ''}</td>
      </tr>`,
    )
    .join('');
  $('#activity-empty').hidden = state.activity.length > 0;
}

function renderStats() {
  const costs = state.notes.map(estimateForNote);
  const usd = costs.reduce((a, c) => a + c.usd, 0);
  const credits = costs.reduce((a, c) => a + c.credits, 0);
  const cards = [
    { b: String(state.notes.length), s: 'notes in thread' },
    { b: fmtUsd(usd), s: 'est. spend (list rates)' },
    { b: fmtCredits(credits), s: 'est. credits' },
  ];
  if (state.accountUsage) {
    cards.push({ b: fmtCredits(state.accountUsage.credits), s: 'account credits · 30 days' });
    cards.push({ b: String(Math.round(state.accountUsage.inputSeconds)), s: 'input seconds · 30 days' });
  }
  $('#usage-cards').innerHTML = cards.map((c) => `<div class="stat"><b>${esc(c.b)}</b><span>${esc(c.s)}</span></div>`).join('');
}

// ---------------------------------------------------------------------------
// Demo stage playback (caption-driven preview of a simulated clip / avatar)
// ---------------------------------------------------------------------------
function stopDemoPlayback() {
  const pb = state.playback;
  if (!pb || !pb.noteId) return;
  pb.timers.forEach((t) => clearTimeout(t));
  if (pb.raf) cancelAnimationFrame(pb.raf);
  const card = cardEl(pb.noteId);
  if (card) {
    const stage = $('[data-stage]', card);
    if (stage) {
      stage.classList.remove('is-playing');
      const playBtn = $('[data-action="play"]', stage);
      if (playBtn) {
        playBtn.innerHTML = icons.play;
        playBtn.setAttribute('aria-label', 'Play demo clip');
      }
      const progress = $('[data-progress]', stage);
      if (progress) progress.style.width = '0%';
    }
  }
  state.playback = { noteId: null, segId: null, timers: [], playing: false, raf: 0 };
}

function startDemoPlayback(noteId) {
  stopDemoPlayback();
  const note = getNote(noteId);
  const card = cardEl(noteId);
  if (!note || !card) return;
  const stage = $('[data-stage]', card);
  if (!stage) return;
  const playBtn = $('[data-action="play"]', stage);
  const caption = $('[data-caption]', stage);
  const progress = $('[data-progress]', stage);
  const segs = normalizeSegments(note.segments);
  if (!segs.length) return;
  const total = Math.max(segs[segs.length - 1].end, 0.8);

  state.playback = { noteId, segId: null, timers: [], playing: true, raf: 0 };
  stage.classList.add('is-playing');
  playBtn.innerHTML = icons.pause;
  playBtn.setAttribute('aria-label', 'Pause demo clip');

  const highlight = (seg) => {
    state.playback.segId = seg.id;
    caption.textContent = seg.text;
    markActiveSegment(card, seg.id);
  };

  highlight(segs[0]);
  segs.forEach((seg) => {
    state.playback.timers.push(setTimeout(() => highlight(seg), seg.start * 1000));
  });
  state.playback.timers.push(setTimeout(() => stopDemoPlayback(), total * 1000 + 120));

  const t0 = performance.now();
  const tick = () => {
    if (!state.playback.playing || state.playback.noteId !== noteId) return;
    const elapsed = (performance.now() - t0) / 1000;
    progress.style.width = `${Math.min(100, (elapsed / total) * 100)}%`;
    if (elapsed < total) state.playback.raf = requestAnimationFrame(tick);
  };
  state.playback.raf = requestAnimationFrame(tick);
}

// ---------------------------------------------------------------------------
// Speech announcements / toasts
// ---------------------------------------------------------------------------
function announce(text) {
  const el = $('#live-status');
  if (!el) return;
  el.textContent = '';
  window.setTimeout(() => {
    el.textContent = text;
  }, 30);
}

let toastTimer = 0;
function toast(text) {
  let el = $('#toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.className = 'toast';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.hidden = true;
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    el.hidden = true;
  }, 4200);
  announce(text);
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------
function describeApiError(err) {
  if (!(err instanceof ApiError)) return err?.message || String(err);
  const parts = [];
  if (err.status) parts.push(`HTTP ${err.status}`);
  if (err.code) parts.push(err.code);
  let hint = '';
  switch (err.code) {
    case 'invalid_api_key':
    case 'missing_api_key':
      hint = 'Check the key in Connect Sign-Speak.';
      break;
    case 'insufficient_credits':
      hint = 'The account has no credits left. Hackathon entrants get $100 at client.sign-speak.com.';
      break;
    case 'quota_exceeded':
      hint = 'The 30-day input-seconds quota is used up.';
      break;
    case 'rate_limited':
      hint = 'Too many requests — wait a moment and try again.';
      break;
    case 'unsupported_media':
      hint = 'This media type was not accepted. Try an MP4 or WebM clip.';
      break;
    case 'wrong_key_type':
      hint = 'This key type cannot call that endpoint (publishable keys cannot read /usage).';
      break;
    case 'network_error':
      hint = 'Check your internet connection.';
      break;
    case 'timeout':
      hint = 'The job took too long. Check its status in the Sign-Speak portal.';
      break;
    case 'file_rejected':
      hint = 'Sign-Speak rejected this file as unreadable.';
      break;
    default:
      break;
  }
  return `${err.message || 'Request failed'}${parts.length ? ` (${parts.join(' · ')})` : ''}${hint ? ` — ${hint}` : ''}${err.requestId ? ` · request ${err.requestId}` : ''}`;
}

// ---------------------------------------------------------------------------
// Steps UI
// ---------------------------------------------------------------------------
function renderSteps(container, steps) {
  container.innerHTML = steps
    .map(
      (s) => `<li class="step" data-step="${esc(s.id)}" data-state="pending">
        <span class="step-dot" aria-hidden="true">✓</span>
        <span class="step-label">${esc(s.label)}</span>
        <span class="step-endpoint">${esc(s.hint || '')}</span>
        <span class="step-detail"></span>
      </li>`,
    )
    .join('');
}

function updateStep(container, id, { state: st, detail } = {}) {
  const li = container.querySelector(`[data-step="${id}"]`);
  if (!li) return;
  if (st) li.dataset.state = st;
  if (st === 'error') {
    const dot = li.querySelector('.step-dot');
    dot.textContent = '!';
  }
  if (detail !== undefined) li.querySelector('.step-detail').textContent = detail || '';
}

function stepDetailText(data, simulated) {
  const bits = [];
  if (data.detail) bits.push(data.detail);
  if (data.endpoint) bits.push(`${data.method || ''} ${data.endpoint} → ${data.status ?? 'ok'}`.replace(/\s+/g, ' ').trim());
  if (data.ms != null) bits.push(`${data.ms} ms`);
  if (data.requestId) bits.push(data.requestId);
  if (simulated) bits.push('simulated');
  return bits.join(' · ');
}

function makeStepHandler({ container, steps, trace }) {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const simulated = !state.backend.isLive;
  return (id, phase, data = {}) => {
    const def = byId.get(id);
    if (!def) return;
    if (phase === 'start') {
      updateStep(container, id, { state: 'active', detail: '' });
      announce(`${def.label}…`);
    } else if (phase === 'progress') {
      updateStep(container, id, { detail: data.detail || '' });
    } else if (phase === 'done') {
      updateStep(container, id, { state: 'done', detail: stepDetailText(data, simulated) });
      const entry = {
        step: id,
        label: def.label,
        method: data.method || '',
        endpoint: data.endpoint || '',
        status: data.status ?? '',
        ms: data.ms ?? null,
        requestId: data.requestId || null,
        detail: data.detail || '',
        simulated,
      };
      const i = trace.findIndex((t) => t.step === id);
      if (i >= 0) trace[i] = entry;
      else trace.push(entry);
      announce(`${def.label} — done`);
    } else if (phase === 'error') {
      updateStep(container, id, { state: 'error', detail: data.detail || '' });
    }
  };
}

function markRunningStepError(container, errText) {
  const active = container.querySelector('.step[data-state="active"]');
  if (active) updateStep(container, active.dataset.step, { state: 'error', detail: errText });
}

// ---------------------------------------------------------------------------
// Thread actions
// ---------------------------------------------------------------------------
function stopAudio() {
  if (state.audio) {
    try {
      state.audio.pause();
    } catch {
      /* ignore */
    }
    state.audio = null;
  }
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
}

function playAudioUrl(url) {
  stopAudio();
  const audio = new Audio(url);
  state.audio = audio;
  const p = audio.play();
  if (p && p.catch) {
    p.catch(() => toast('The browser blocked audio playback. Press Listen again.'));
  }
}

async function onListen(btn) {
  const noteId = btn.dataset.noteId;
  const note = getNote(noteId);
  if (!note) return;

  if (state.backendKind === 'demo') {
    if (note.audioUrl) {
      playAudioUrl(note.audioUrl);
      return;
    }
    if (!('speechSynthesis' in window)) {
      toast('This browser has no built-in voice. In live mode, Sign-Speak TTS plays the MP3 here.');
      return;
    }
    stopAudio();
    const utterance = new SpeechSynthesisUtterance(note.text);
    utterance.lang = 'en-US';
    utterance.rate = 0.95;
    window.speechSynthesis.speak(utterance);
    toast('Reading the note aloud with the browser voice (demo). Live mode uses Sign-Speak TTS (tts.1).');
    return;
  }

  if (note.audioUrl) {
    playAudioUrl(note.audioUrl);
    return;
  }
  if (note.audioKind === 'browser') {
    stopAudio();
    const u = new SpeechSynthesisUtterance(note.text);
    u.lang = 'en-US';
    window.speechSynthesis?.speak(u);
    return;
  }

  // Live: make the Sign-Speak voice note on demand.
  const original = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = `${icons.volume} Making voice note…`;
  try {
    const spoken = await state.backend.speak({ text: note.text, voice: state.settings.voice });
    if (spoken.kind === 'audio') {
      note.audioUrl = spoken.url;
      note.audioKind = 'audio';
      note.usage = { ...note.usage, ttsSeconds: note.durationSec || segmentsDuration(note.segments) };
      const traceEntry = { step: 'speak', label: 'Voice note (TTS)', method: 'POST', endpoint: '/v1/audio/speech', status: 200, ms: null, requestId: null, detail: `model: tts.1 · ${spoken.size} bytes`, simulated: false };
      note.trace = [...(note.trace || []).filter((t) => t.step !== 'speak'), traceEntry];
      store.saveThread(window.localStorage, state.notes);
      renderStats();
      playAudioUrl(spoken.url);
      toast('Voice note ready — playing the Sign-Speak MP3.');
    }
    btn.disabled = false;
    btn.innerHTML = original;
  } catch (err) {
    btn.disabled = false;
    btn.innerHTML = original;
    toast(describeApiError(err));
  }
}

function onSrt(noteId) {
  const note = getNote(noteId);
  if (!note) return;
  const srt = note.srt || toSrt(note.segments);
  const blob = new Blob([srt], { type: 'application/x-subrip' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `handnote-${note.id}.srt`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  toast('Caption file (.srt) downloaded.');
}

async function onCopy(btn, noteId) {
  const note = getNote(noteId);
  if (!note) return;
  try {
    await navigator.clipboard.writeText(note.text);
    const old = btn.innerHTML;
    btn.innerHTML = `${icons.check} Copied`;
    toast('Transcript copied to the clipboard.');
    window.setTimeout(() => {
      btn.innerHTML = old;
    }, 1800);
  } catch {
    toast('Copying is blocked in this browser. Select the text instead.');
  }
}

async function onRefreshMedia(btn, noteId) {
  const note = getNote(noteId);
  if (!note || !note.generationId) return;
  if (state.backendKind === 'demo') {
    toast('Refreshing a signing video needs live mode.');
    return;
  }
  btn.disabled = true;
  btn.textContent = 'Refreshing…';
  try {
    const res = await state.backend.refreshGeneration(note.generationId);
    note.videoUrl = res.videoUrl;
    note.expiresAt = res.expiresAt;
    note.mediaExpired = false;
    if (res.segments?.length) note.segments = res.segments;
    store.saveThread(window.localStorage, state.notes);
    renderThread();
    toast('Signing video link refreshed.');
  } catch (err) {
    btn.disabled = false;
    btn.textContent = 'Refresh signing video';
    toast(describeApiError(err));
  }
}

function onSegmentClick(btn) {
  const noteId = btn.dataset.noteId;
  const note = getNote(noteId);
  if (!note) return;
  const seg = note.segments.find((s) => s.id === btn.dataset.segId);
  if (!seg) return;
  const card = cardEl(noteId);
  const video = card?.querySelector('video');
  if (video) {
    try {
      video.currentTime = seg.start;
      const p = video.play();
      p?.catch?.(() => {});
    } catch {
      /* ignore */
    }
  } else {
    stopDemoPlayback();
    const stage = $('[data-stage]', card);
    const caption = stage ? $('[data-caption]', stage) : null;
    if (caption) caption.textContent = seg.text;
  }
  markActiveSegment(card, seg.id);
  announce(seg.text);
}

async function onThreadSubmit(e) {
  const form = e.target.closest('form[data-feedback-form]');
  if (!form) return;
  e.preventDefault();
  const noteId = form.dataset.noteId;
  const note = getNote(noteId);
  if (!note) return;
  const status = $('.feedback-status', form);
  const submitBtn = $('button[type="submit"]', form);
  const segmentId = form.elements.segment.value;
  const rating = form.elements.rating.value;
  const correction = form.elements.correction.value.trim();
  const seg = note.segments.find((s) => s.id === segmentId);

  submitBtn.disabled = true;
  status.textContent = 'Sending…';
  try {
    const res = await state.backend.rateSegment({ segmentId, rating, correction });
    note.feedback = { ...(note.feedback || {}), [segmentId]: { rating, correction } };
    store.saveThread(window.localStorage, state.notes);
    status.textContent = res.simulated
      ? 'Thanks — saved in this demo. Live mode sends POST /v1/feedback to Sign-Speak.'
      : `Thanks — sent to Sign-Speak (POST /v1/feedback${res.feedbackId ? ` · ${res.feedbackId}` : ''}).`;
    form.elements.correction.value = '';
    announce(`Feedback sent for line ${formatClock(seg?.start || 0)}.`);
  } catch (err) {
    status.textContent = '';
    toast(describeApiError(err));
  } finally {
    submitBtn.disabled = false;
  }
}

function onThreadClick(e) {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const { action, noteId } = btn.dataset;
  switch (action) {
    case 'play':
      if (state.playback.playing && state.playback.noteId === noteId) stopDemoPlayback();
      else startDemoPlayback(noteId);
      break;
    case 'segment':
      onSegmentClick(btn);
      break;
    case 'listen':
      onListen(btn);
      break;
    case 'srt':
      onSrt(noteId);
      break;
    case 'copy':
      onCopy(btn, noteId);
      break;
    case 'refresh':
      onRefreshMedia(btn, noteId);
      break;
    default:
      break;
  }
}

function addNote(note) {
  state.notes.push(note);
  store.saveThread(window.localStorage, state.notes);
  renderThread();
  renderStats();
  announce(`New ${note.kind === 'sign' ? 'sign' : 'voice'} note added from ${PEOPLE[note.authorId]?.name || 'family'}.`);
  const li = document.getElementById(`note-li-${note.id}`);
  li?.scrollIntoView?.({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' });
}

function resetDemoThread() {
  stopAudio();
  stopDemoPlayback();
  store.clearThread(window.localStorage);
  state.notes = buildDemoNotes();
  store.saveThread(window.localStorage, state.notes);
  renderThread();
  renderStats();
  toast('Thread reset to the four demo notes.');
}

// ---------------------------------------------------------------------------
// Sign flow → create a sign note
// ---------------------------------------------------------------------------
async function runSignFlow(source, container) {
  const steps = SIGN_STEPS;
  renderSteps(container, steps);
  const trace = [];
  const onStep = makeStepHandler({ container, steps, trace });
  const started = Date.now();

  try {
    const res = await state.backend.readSigns({ source, model: state.settings.model, onStep });
    const isLive = state.backend.isLive;
    const durationSec = res.durationSec || segmentsDuration(res.segments);

    const note = {
      id: store.newId('note'),
      authorId: 'mina',
      kind: 'sign',
      demo: !isLive,
      createdAt: Date.now(),
      text: res.text,
      segments: res.segments,
      confidence: res.confidence ?? null,
      durationSec,
      model: res.model || state.settings.model,
      translationId: res.translationId || null,
      captionFileUrl: res.captionFileUrl || null,
      srt: res.srt || toSrt(res.segments),
      usage: { slrSeconds: res.usage?.inputSeconds ?? durationSec, ttsSeconds: 0 },
      trace: [...trace],
      feedback: {},
    };
    if (source.url) note.clipUrl = source.url;

    // Voice note for the hearing side — a TTS failure never loses the transcript.
    try {
      const spoken = await state.backend.speak({ text: res.text, voice: state.settings.voice, onStep });
      note.usage.ttsSeconds = durationSec;
      if (spoken.kind === 'audio') {
        note.audioUrl = spoken.url;
        note.audioKind = 'audio';
      } else {
        note.audioKind = 'browser';
      }
    } catch (ttsErr) {
      const msg = describeApiError(ttsErr);
      note.ttsError = msg;
      onStep('speak', 'error', { detail: msg });
      trace.push({ step: 'speak', label: 'Voice note (TTS)', method: 'POST', endpoint: '/v1/audio/speech', status: ttsErr.status || '', ms: null, requestId: ttsErr.requestId || null, detail: `failed: ${msg}`, simulated: false });
    }

    note.trace = [...trace];
    note.elapsedMs = Date.now() - started;
    return note;
  } catch (err) {
    markRunningStepError(container, describeApiError(err));
    throw err;
  }
}

function resetSignState() {
  if (state.sign?.stream) state.sign.stream.getTracks().forEach((t) => t.stop());
  if (state.sign?.timerId) clearInterval(state.sign.timerId);
  state.sign = {
    stage: 'idle',
    stream: null,
    recorder: null,
    chunks: [],
    blob: null,
    blobUrl: null,
    filename: null,
    timerId: 0,
    startedAt: 0,
    sampleId: SIGN_SAMPLES[0].id,
  };
}

function openSignDialog() {
  resetSignState();
  const dlg = $('#dlg-sign');
  const live = state.backend.isLive;
  $('#sign-demo-note').hidden = live;
  $('#sign-error').hidden = true;
  $('#sign-error').textContent = '';
  $('#sign-steps').innerHTML = '';
  $('#sign-source-note').textContent = '';
  $('#record-timer').hidden = true;
  $('#btn-retake').hidden = true;
  $('#btn-sign-send').disabled = false;
  const video = $('#sign-preview');
  video.hidden = true;
  video.srcObject = null;
  video.removeAttribute('src');
  video.controls = false;
  video.muted = true;
  $('#sign-camera-placeholder').hidden = false;
  $('#sign-camera-text').textContent = 'Starting the camera… if it stays off, upload a video or use a sample clip below.';
  $('#btn-record').disabled = true;
  $('#btn-record').textContent = 'Start recording';

  const clipSelect = $('#demo-clip');
  clipSelect.innerHTML = SIGN_SAMPLES.map((s) => `<option value="${esc(s.id)}">${esc(s.title)} · ${esc(formatDuration(s.durationSec, false))}</option>`).join('');
  clipSelect.value = state.sign.sampleId;

  dlg.showModal();
  startCamera();
}

async function startCamera() {
  const video = $('#sign-preview');
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    $('#sign-camera-text').textContent = 'This browser has no camera recording. Upload a video or pick a sample clip below.';
    $('#sign-source-note').textContent = 'No camera here — choose a sample clip or upload a video.';
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 } },
      audio: true,
    });
    if (!state.sign || !$('#dlg-sign').open) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    state.sign.stream = stream;
    video.srcObject = stream;
    video.muted = true;
    video.hidden = false;
    video.controls = false;
    $('#sign-camera-placeholder').hidden = true;
    await video.play().catch(() => {});
    $('#btn-record').disabled = false;
    $('#sign-source-note').textContent = 'Camera ready. Press “Start recording” when you are ready to sign.';
  } catch (err) {
    $('#sign-camera-text').textContent = `Camera unavailable (${err.name || 'error'}). Upload a video or pick a sample clip below.`;
    $('#sign-source-note').textContent = 'No camera — choose a sample clip or upload a video.';
  }
}

function pickVideoMime() {
  const types = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];
  if (!window.MediaRecorder?.isTypeSupported) return '';
  return types.find((t) => MediaRecorder.isTypeSupported(t)) || '';
}

function toggleRecord() {
  const sign = state.sign;
  if (!sign) return;
  if (sign.stage === 'recording') {
    try {
      sign.recorder?.stop();
    } catch {
      /* ignore */
    }
    return;
  }
  if (!sign.stream) return;
  const mime = pickVideoMime();
  let rec;
  try {
    rec = new MediaRecorder(sign.stream, mime ? { mimeType: mime } : undefined);
  } catch {
    try {
      rec = new MediaRecorder(sign.stream);
    } catch {
      $('#sign-source-note').textContent = 'Recording is not supported in this browser. Upload a video or pick a sample clip.';
      return;
    }
  }
  sign.chunks = [];
  sign.recorder = rec;
  sign.recMime = rec.mimeType || mime || 'video/webm';
  rec.ondataavailable = (ev) => {
    if (ev.data && ev.data.size) sign.chunks.push(ev.data);
  };
  rec.onstop = () => finishRecording();
  rec.start(250);
  sign.stage = 'recording';
  sign.startedAt = Date.now();
  $('#btn-record').textContent = 'Stop recording';
  $('#record-timer').hidden = false;
  $('#record-timer').textContent = '0:00';
  sign.timerId = window.setInterval(() => {
    const elapsed = (Date.now() - sign.startedAt) / 1000;
    $('#record-timer').textContent = formatDuration(elapsed, false);
  }, 250);
  announce('Recording started.');
}

function finishRecording() {
  const sign = state.sign;
  if (!sign) return;
  clearInterval(sign.timerId);
  sign.timerId = 0;
  $('#record-timer').hidden = true;
  const type = sign.recMime || 'video/webm';
  const blob = new Blob(sign.chunks, { type });
  sign.chunks = [];
  sign.blob = blob;
  sign.filename = `mina-sign.${type.includes('mp4') ? 'mp4' : 'webm'}`;
  sign.blobUrl = URL.createObjectURL(blob);
  sign.stage = 'review';
  if (sign.stream) {
    sign.stream.getTracks().forEach((t) => t.stop());
    sign.stream = null;
  }
  const video = $('#sign-preview');
  video.srcObject = null;
  video.src = sign.blobUrl;
  video.muted = false;
  video.controls = true;
  video.loop = true;
  video.hidden = false;
  $('#sign-camera-placeholder').hidden = true;
  $('#btn-record').disabled = true;
  $('#btn-record').textContent = 'Start recording';
  $('#btn-retake').hidden = false;
  const mb = (blob.size / (1024 * 1024)).toFixed(1);
  $('#sign-source-note').textContent = `Clip recorded (${mb} MB). Press “Send as sign note”, or Retake. In demo mode the transcript is a simulated sample.`;
  announce('Recording stopped. Review the clip, then send.');
}

function retakeRecording() {
  const sign = state.sign;
  if (!sign) return;
  if (sign.blobUrl) URL.revokeObjectURL(sign.blobUrl);
  sign.blob = null;
  sign.blobUrl = null;
  sign.filename = null;
  sign.stage = 'idle';
  const video = $('#sign-preview');
  video.removeAttribute('src');
  video.hidden = true;
  video.controls = false;
  video.loop = false;
  video.muted = true;
  $('#btn-retake').hidden = true;
  $('#btn-record').disabled = true;
  $('#btn-record').textContent = 'Start recording';
  $('#sign-camera-placeholder').hidden = false;
  $('#sign-camera-text').textContent = 'Starting the camera… if it stays off, upload a video or use a sample clip below.';
  startCamera();
}

function onSignFileChange(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  const sign = state.sign;
  if (sign.stream) {
    sign.stream.getTracks().forEach((t) => t.stop());
    sign.stream = null;
  }
  if (sign.blobUrl) URL.revokeObjectURL(sign.blobUrl);
  sign.blob = file;
  sign.filename = file.name || 'clip.webm';
  sign.blobUrl = URL.createObjectURL(file);
  sign.stage = 'review';
  const video = $('#sign-preview');
  video.srcObject = null;
  video.src = sign.blobUrl;
  video.controls = true;
  video.muted = false;
  video.hidden = false;
  $('#sign-camera-placeholder').hidden = true;
  $('#btn-retake').hidden = false;
  $('#btn-record').disabled = true;
  $('#sign-source-note').textContent = `Video loaded: ${file.name}. Press “Send as sign note”.`;
  e.target.value = '';
}

async function sendSignNote() {
  const sign = state.sign;
  if (!sign || state.busy) return;
  const errBox = $('#sign-error');
  errBox.hidden = true;
  errBox.textContent = '';

  const live = state.backend.isLive;
  if (live && !sign.blob) {
    errBox.textContent = 'Record a clip, upload a video file, or press Retake first. Live mode needs a real clip to send to Sign-Speak.';
    errBox.hidden = false;
    return;
  }
  if (sign.stage === 'recording') {
    errBox.textContent = 'Stop the recording first.';
    errBox.hidden = false;
    return;
  }

  const sampleId = $('#demo-clip').value || SIGN_SAMPLES[0].id;
  const source = sign.blob
    ? { blob: sign.blob, filename: sign.filename, url: sign.blobUrl, sampleId }
    : { sampleId };

  state.busy = true;
  $('#btn-sign-send').disabled = true;
  try {
    const note = await runSignFlow(source, $('#sign-steps'));
    addNote(note);
    state.busy = false;
    closeSignDialog(true);
    toast(`Sign note sent — IRIS 5 wrote: “${note.text.slice(0, 70)}${note.text.length > 70 ? '…' : ''}”`);
  } catch (err) {
    state.busy = false;
    $('#btn-sign-send').disabled = false;
    errBox.textContent = describeApiError(err);
    errBox.hidden = false;
    announce('Sign note failed.');
  }
}

function closeSignDialog(keepClip = false) {
  const sign = state.sign;
  if (sign) {
    if (sign.stream) sign.stream.getTracks().forEach((t) => t.stop());
    if (sign.timerId) clearInterval(sign.timerId);
    if (sign.recorder && sign.recorder.state !== 'inactive') {
      try {
        sign.recorder.onstop = null;
        sign.recorder.stop();
      } catch {
        /* ignore */
      }
    }
    if (!keepClip && sign.blobUrl) URL.revokeObjectURL(sign.blobUrl);
  }
  const dlg = $('#dlg-sign');
  if (dlg.open) dlg.close();
}

// ---------------------------------------------------------------------------
// Reply flow → voice note → signing avatar video
// ---------------------------------------------------------------------------
function resetReplyState() {
  if (state.reply?.voiceStream) state.reply.voiceStream.getTracks().forEach((t) => t.stop());
  if (state.reply?.timerId) clearInterval(state.reply.timerId);
  state.reply = {
    sampleId: '',
    transcribed: null, // {text, segments, usage, transcriptionId}
    voiceStream: null,
    recorder: null,
    chunks: [],
    timerId: 0,
    startedAt: 0,
    recMime: '',
  };
}

function openReplyDialog() {
  resetReplyState();
  const dlg = $('#dlg-reply');
  const live = state.backend.isLive;
  $('#reply-error').hidden = true;
  $('#reply-text').value = '';
  $('#reply-count').textContent = '0';
  $('#reply-steps').innerHTML = '';
  $('#voice-record-row').hidden = !live;
  $('#btn-reply-send').disabled = false;
  $('#voice-status').textContent = '';
  $('#voice-timer').hidden = true;
  $('#btn-record-voice').disabled = false;
  $('#btn-record-voice').textContent = 'Record voice';

  const sel = $('#demo-voice');
  sel.innerHTML =
    `<option value="">— Type your own message —</option>` +
    VOICE_SAMPLES.map((s) => `<option value="${esc(s.id)}">${esc(s.title)} · ${esc(formatDuration(s.durationSec, false))}</option>`).join('');
  sel.value = '';
  dlg.showModal();
  $('#reply-text').focus();
}

function onDemoVoiceChange() {
  const sel = $('#demo-voice');
  const sample = sel.value ? findVoiceSample(sel.value) : null;
  if (!sample) {
    state.reply.sampleId = '';
    return;
  }
  state.reply.sampleId = sample.id;
  state.reply.transcribed = null;
  const text = normalizeSegments(sample.segments)
    .map((s) => s.text)
    .join(' ');
  const textarea = $('#reply-text');
  textarea.value = text;
  $('#reply-count').textContent = String(text.length);
}

function onReplyTextInput() {
  const textarea = $('#reply-text');
  $('#reply-count').textContent = String(textarea.value.length);
  // Editing a sample's text turns it into a fresh typed message.
  if (state.reply.sampleId) {
    const sample = findVoiceSample(state.reply.sampleId);
    const sampleText = normalizeSegments(sample.segments)
      .map((s) => s.text)
      .join(' ');
    if (textarea.value !== sampleText) {
      state.reply.sampleId = '';
      $('#demo-voice').value = '';
    }
  }
}

async function toggleVoiceRecord() {
  const reply = state.reply;
  if (!reply) return;
  const live = state.backend.isLive;
  if (!live) {
    toast('Voice recording runs in live mode. Pick a demo sample or type a message here.');
    return;
  }
  if (reply.recorder && reply.recorder.state === 'recording') {
    try {
      reply.recorder.stop();
    } catch {
      /* ignore */
    }
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    $('#voice-status').textContent = 'Recording is not supported in this browser — type the message instead.';
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    reply.voiceStream = stream;
    reply.chunks = [];
    const rec = new MediaRecorder(stream);
    reply.recorder = rec;
    reply.recMime = rec.mimeType || 'audio/webm';
    rec.ondataavailable = (ev) => {
      if (ev.data && ev.data.size) reply.chunks.push(ev.data);
    };
    rec.onstop = () => finishVoiceRecording();
    rec.start(250);
    reply.startedAt = Date.now();
    $('#btn-record-voice').textContent = 'Stop recording';
    $('#voice-timer').hidden = false;
    $('#voice-timer').textContent = '0:00';
    $('#voice-status').textContent = 'Recording…';
    reply.timerId = window.setInterval(() => {
      $('#voice-timer').textContent = formatDuration((Date.now() - reply.startedAt) / 1000, false);
    }, 250);
  } catch (err) {
    $('#voice-status').textContent = `Microphone unavailable (${err.name || 'error'}). Type the message instead.`;
  }
}

async function finishVoiceRecording() {
  const reply = state.reply;
  if (!reply) return;
  clearInterval(reply.timerId);
  reply.timerId = 0;
  $('#voice-timer').hidden = true;
  $('#btn-record-voice').textContent = 'Record voice';
  if (reply.voiceStream) {
    reply.voiceStream.getTracks().forEach((t) => t.stop());
    reply.voiceStream = null;
  }
  const type = reply.recMime || 'audio/webm';
  const blob = new Blob(reply.chunks, { type });
  reply.chunks = [];
  if (!blob.size) {
    $('#voice-status').textContent = 'No audio was captured. Try again.';
    return;
  }
  const filename = `grandma-voice.${type.includes('mp4') ? 'm4a' : 'webm'}`;
  const errBox = $('#reply-error');
  errBox.hidden = true;
  $('#btn-record-voice').disabled = true;
  $('#btn-reply-send').disabled = true;

  const steps = VOICE_STEPS.filter((s) => ['upload', 'verify', 'transcribe', 'result'].includes(s.id));
  const container = $('#reply-steps');
  renderSteps(container, steps);
  const trace = [];
  const onStep = makeStepHandler({ container, steps, trace });

  try {
    const res = await state.backend.transcribeVoice({ source: { blob, filename }, onStep });
    reply.transcribed = {
      text: res.text,
      segments: res.segments,
      usage: res.usage,
      transcriptionId: res.transcriptionId,
      trace: [...trace],
    };
    $('#reply-text').value = res.text;
    $('#reply-count').textContent = String(res.text.length);
    $('#voice-status').textContent = 'Transcribed by Sign-Speak (asr.1). You can edit the text before sending.';
    announce('Voice note transcribed.');
  } catch (err) {
    markRunningStepError(container, describeApiError(err));
    errBox.textContent = describeApiError(err);
    errBox.hidden = false;
  } finally {
    $('#btn-record-voice').disabled = false;
    $('#btn-reply-send').disabled = false;
  }
}

function replySegmentsFor(text) {
  const reply = state.reply;
  if (reply.transcribed?.segments?.length) return reply.transcribed.segments;
  if (reply.sampleId) {
    const sample = findVoiceSample(reply.sampleId);
    const sampleText = normalizeSegments(sample.segments)
      .map((s) => s.text)
      .join(' ');
    if (text === sampleText) return normalizeSegments(sample.segments);
  }
  return estimateSegments(text);
}

async function sendVoiceNote() {
  const reply = state.reply;
  if (!reply || state.busy) return;
  const errBox = $('#reply-error');
  errBox.hidden = true;
  errBox.textContent = '';
  const text = $('#reply-text').value.replace(/\s+/g, ' ').trim();
  if (!text) {
    errBox.textContent = 'Write a message first — or pick a demo sample voice note.';
    errBox.hidden = false;
    $('#reply-text').focus();
    return;
  }

  const isLive = state.backend.isLive;
  const segments = replySegmentsFor(text);
  const useSegmentsInRequest = isLive && (reply.transcribed?.segments?.length || 0) > 0;
  const steps = reply.transcribed ? VOICE_TEXT_STEPS : VOICE_STEPS.filter((s) => s.id === 'generate' || s.id === 'render');
  const container = $('#reply-steps');
  renderSteps(container, steps);
  const trace = reply.transcribed ? [...reply.transcribed.trace] : [];
  const onStep = makeStepHandler({ container, steps, trace });

  state.busy = true;
  $('#btn-reply-send').disabled = true;
  try {
    const res = await state.backend.makeAvatarVideo({
      text,
      segments: useSegmentsInRequest ? segments : undefined,
      avatar: state.settings.avatar,
      onStep,
    });
    const outSegments = res.segments?.length ? res.segments : segments;
    const durationSec = res.durationSec || segmentsDuration(outSegments);
    const note = {
      id: store.newId('note'),
      authorId: 'rose',
      kind: 'voice',
      demo: !isLive,
      createdAt: Date.now(),
      text,
      segments: outSegments,
      durationSec,
      model: 'slg.3.md',
      avatar: res.avatar || state.settings.avatar,
      generationId: res.generationId || null,
      videoUrl: res.videoUrl || null,
      expiresAt: res.expiresAt || null,
      srt: toSrt(outSegments),
      usage: {
        slgSeconds: res.usage?.inputSeconds ?? durationSec,
        asrSeconds: reply.transcribed?.usage?.inputSeconds || 0,
      },
      trace: [...trace],
      feedback: {},
    };
    addNote(note);
    state.busy = false;
    closeReplyDialog();
    toast(`Voice note sent — a signing video for Mina (${formatDuration(durationSec)}).`);
  } catch (err) {
    state.busy = false;
    $('#btn-reply-send').disabled = false;
    errBox.textContent = describeApiError(err);
    errBox.hidden = false;
    announce('Voice note failed.');
  }
}

function closeReplyDialog() {
  const reply = state.reply;
  if (reply) {
    if (reply.voiceStream) reply.voiceStream.getTracks().forEach((t) => t.stop());
    if (reply.timerId) clearInterval(reply.timerId);
    if (reply.recorder && reply.recorder.state !== 'inactive') {
      try {
        reply.recorder.onstop = null;
        reply.recorder.stop();
      } catch {
        /* ignore */
      }
    }
  }
  const dlg = $('#dlg-reply');
  if (dlg.open) dlg.close();
}

// ---------------------------------------------------------------------------
// Connect dialog
// ---------------------------------------------------------------------------
function modeStatusText() {
  if (state.backendKind === 'live-server') {
    return 'Live via the Handnote server: a Sign-Speak key is configured in the server environment (SIGN_SPEAK_API_KEY). No key is needed in this browser.';
  }
  if (state.backendKind === 'live-browser') {
    return 'Live — calling api.sign-speak.com with the key saved in this browser.';
  }
  if (state.serverConfig.live) {
    return 'Demo mode is on. This site also has a server key — switch to Live below to use it.';
  }
  return 'Demo mode — sample notes only. Add a Sign-Speak API key below to run the real API from this browser.';
}

function fillSelect(select, options) {
  select.innerHTML = options.map((o) => `<option value="${esc(o.id)}">${esc(o.label)}</option>`).join('');
}

function openConnectDialog() {
  fillSelect($('#model-select'), SLR_MODELS.map((m) => ({ id: m.id, label: `${m.label} — ${m.note} · $${m.batchPerMin}/min` })));
  fillSelect($('#avatar-select'), AVATARS.map((a) => ({ id: a.id, label: a.label })));
  fillSelect($('#voice-select'), VOICES.map((v) => ({ id: v.id, label: v.label })));

  const s = state.settings;
  $('#model-select').value = SLR_MODELS.some((m) => m.id === s.model) ? s.model : 'iris.5.glance';
  $('#avatar-select').value = AVATARS.some((a) => a.id === s.avatar) ? s.avatar : 'v2-subject-2';
  $('#voice-select').value = VOICES.some((v) => v.id === s.voice) ? s.voice : 'default-female';
  $('#api-key').value = s.apiKey || '';
  $('#remember-key').checked = !!s.rememberKey;
  const live = state.backendKind !== 'demo';
  $('#mode-live').checked = live;
  $('#mode-demo').checked = !live;
  $('#connect-error').hidden = true;
  $('#connect-status').textContent = modeStatusText();
  $('#usage-report').textContent = 'Live mode with a secret key can read GET /v1/usage here.';
  if (state.accountUsage) renderUsageReport(state.accountUsage);
  $('#dlg-connect').showModal();
}

function renderUsageReport(usage) {
  const el = $('#usage-report');
  if (!usage) {
    el.textContent = 'No usage returned for the last 30 days.';
    return;
  }
  const quota = usage.quota?.input_seconds;
  const quotaText = quota ? ` · quota used ${quota.used_seconds ?? 0} s${quota.limit_seconds != null ? ` of ${quota.limit_seconds} s` : ''}` : '';
  el.textContent = `Last 30 days: ${fmtCredits(usage.credits)} · ${Math.round(usage.inputSeconds)} input seconds · ${usage.requests} requests${quotaText}`;
}

function readConnectSettings() {
  const s = state.settings;
  s.model = $('#model-select').value;
  s.avatar = $('#avatar-select').value;
  s.voice = $('#voice-select').value;
  s.rememberKey = $('#remember-key').checked;
  s.apiKey = $('#api-key').value.trim();
  return s;
}

function persistSettings() {
  store.saveSettings(window.localStorage, window.sessionStorage, state.settings);
  if (state.backend?.setDefaults) {
    state.backend.setDefaults({ model: state.settings.model, avatar: state.settings.avatar, voice: state.settings.voice });
  }
}

function showConnectError(text) {
  const el = $('#connect-error');
  el.textContent = text;
  el.hidden = !text;
}

async function connectSave() {
  const s = readConnectSettings();
  const requestedMode = document.querySelector('input[name="mode"]:checked')?.value || 'demo';
  showConnectError('');
  const status = $('#connect-status');

  if (requestedMode === 'demo') {
    s.mode = 'demo';
    persistSettings();
    buildBackend();
    status.textContent = 'Demo mode is on — sample notes and simulated steps.';
    announce('Demo mode on.');
    return;
  }

  // Live mode
  if (!s.apiKey && !state.serverConfig.live) {
    showConnectError('Enter a Sign-Speak API key to turn on live mode, or choose Demo mode.');
    return;
  }
  if (s.apiKey && !/^s8k_(sk|pk)_/.test(s.apiKey)) {
    showConnectError('That does not look like a Sign-Speak key — keys start with s8k_sk_ (secret) or s8k_pk_ (publishable).');
    return;
  }

  const btn = $('#btn-connect-save');
  btn.disabled = true;
  status.textContent = 'Testing the connection…';
  try {
    const testClient = s.apiKey
      ? new SignSpeakClient({ apiKey: s.apiKey, onCall: recordCall })
      : new SignSpeakClient({ proxy: true, onCall: recordCall });
    const models = await testClient.listModels();
    const count = Array.isArray(models?.data) ? models.data.length : 0;
    s.mode = 'live';
    persistSettings();
    buildBackend();
    status.textContent = `Connected ✓ — ${count} models available${state.backendKind === 'live-server' ? ' through the server key' : ''}. Live mode is on.`;
    announce('Connected to Sign-Speak. Live mode is on.');
  } catch (err) {
    showConnectError(describeApiError(err));
    status.textContent = 'Connection test failed — nothing was saved as live.';
  } finally {
    btn.disabled = false;
  }
}

function connectDemoMode() {
  state.settings.mode = 'demo';
  persistSettings();
  buildBackend();
  $('#connect-status').textContent = modeStatusText();
  showConnectError('');
  announce('Demo mode on.');
}

function connectForgetKey() {
  store.forgetKey(window.localStorage, window.sessionStorage);
  state.settings.apiKey = '';
  state.settings.mode = 'demo';
  $('#api-key').value = '';
  persistSettings();
  buildBackend();
  $('#connect-status').textContent = 'Key removed from this browser. ' + modeStatusText();
  showConnectError('');
  announce('API key forgotten.');
}

async function checkUsage() {
  const el = $('#usage-report');
  if (state.backendKind === 'demo') {
    el.textContent = 'Usage is available in live mode only — connect a Sign-Speak secret key first.';
    return;
  }
  el.textContent = 'Reading usage…';
  try {
    const usage = await state.backend.getUsageSummary();
    state.accountUsage = usage;
    renderUsageReport(usage);
    renderStats();
  } catch (err) {
    el.textContent = `Could not read usage: ${describeApiError(err)}`;
  }
}

// ---------------------------------------------------------------------------
// Text size
// ---------------------------------------------------------------------------
function applyTextScale(scale) {
  document.documentElement.style.fontSize = `${Math.round(16 * scale)}px`;
  const btn = $('#btn-text-scale');
  if (btn) {
    btn.setAttribute('aria-label', `Make all text larger — now ${Math.round(scale * 100)}%`);
    btn.title = `Text size: ${Math.round(scale * 100)}%`;
  }
}

function cycleTextScale() {
  const order = [1, 1.25, 1.5];
  const i = order.indexOf(state.settings.textScale);
  const next = order[(i + 1) % order.length];
  state.settings.textScale = next;
  applyTextScale(next);
  persistSettings();
  toast(`Text size ${Math.round(next * 100)}%.`);
}

// ---------------------------------------------------------------------------
// Wiring & boot
// ---------------------------------------------------------------------------
function bindEvents() {
  $('#btn-how').addEventListener('click', () => $('#dlg-how').showModal());
  $('#btn-connect').addEventListener('click', openConnectDialog);
  $('#btn-text-scale').addEventListener('click', cycleTextScale);
  $('#btn-sign').addEventListener('click', openSignDialog);
  $('#btn-voice').addEventListener('click', openReplyDialog);
  $('#btn-reset-demo').addEventListener('click', resetDemoThread);

  $$('[data-close]').forEach((b) =>
    b.addEventListener('click', () => {
      const dlg = document.getElementById(b.dataset.close);
      if (dlg?.open) dlg.close();
    }),
  );

  $('#thread').addEventListener('click', onThreadClick);
  $('#thread').addEventListener('submit', onThreadSubmit);

  // Sign dialog
  $('#btn-record').addEventListener('click', toggleRecord);
  $('#btn-retake').addEventListener('click', retakeRecording);
  $('#sign-file').addEventListener('change', onSignFileChange);
  $('#btn-sign-cancel').addEventListener('click', () => closeSignDialog(false));
  $('#btn-sign-send').addEventListener('click', sendSignNote);
  $('#dlg-sign').addEventListener('close', () => closeSignDialog(true));
  $('#demo-clip').addEventListener('change', () => {
    if (state.sign) state.sign.sampleId = $('#demo-clip').value;
  });

  // Reply dialog
  $('#demo-voice').addEventListener('change', onDemoVoiceChange);
  $('#reply-text').addEventListener('input', onReplyTextInput);
  $('#btn-record-voice').addEventListener('click', toggleVoiceRecord);
  $('#btn-reply-cancel').addEventListener('click', closeReplyDialog);
  $('#btn-reply-send').addEventListener('click', sendVoiceNote);
  $('#dlg-reply').addEventListener('close', closeReplyDialog);

  // Connect dialog
  $('#btn-connect-save').addEventListener('click', connectSave);
  $('#btn-connect-demo').addEventListener('click', connectDemoMode);
  $('#btn-connect-forget').addEventListener('click', connectForgetKey);
  $('#btn-check-usage').addEventListener('click', checkUsage);
  for (const id of ['#model-select', '#avatar-select', '#voice-select', '#remember-key']) {
    $(id).addEventListener('change', () => {
      readConnectSettings();
      persistSettings();
    });
  }

  // Dialogs: click on the backdrop closes them.
  $$('dialog.dialog').forEach((dlg) => {
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg) dlg.close();
    });
  });
}

function setFastModeFromUrl() {
  const params = new URLSearchParams(window.location.search);
  state.fast = params.get('fast') === '1' || window.__HANDNOTE_FAST__ === true;
}

async function boot() {
  setFastModeFromUrl();
  applyTextScale(state.settings.textScale);
  state.serverConfig = await detectServer();
  const hasStoredSettings = window.localStorage.getItem(store.KEYS.settings) !== null;
  if (state.serverConfig.live && !hasStoredSettings) state.settings.mode = 'live';

  buildBackend();

  const stored = store.loadThread(window.localStorage);
  if (stored && stored.length) {
    state.notes = stored;
  } else {
    state.notes = buildDemoNotes();
    store.saveThread(window.localStorage, state.notes);
  }

  renderPeople();
  renderThread();
  renderActivity();
  renderStats();
  bindEvents();
  document.documentElement.dataset.ready = 'true';
}

export { boot };
