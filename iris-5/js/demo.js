// Demo data and the DemoBackend — Handnote works with no API key by replaying
// bundled sample notes. Everything here is simulated: no network request is
// made, and every surface that shows it is labelled "Demo".

import { DEMO_DELAYS } from './config.js';
import { toSrt, normalizeSegments, estimateSegments, segmentsDuration, segmentsToText } from './captions.js';

export const PEOPLE = {
  mina: {
    id: 'mina',
    name: 'Mina',
    role: 'deaf',
    roleLabel: 'Signs ASL',
    blurb: 'Granddaughter',
    color: '#0B5D5A',
    initials: 'M',
  },
  rose: {
    id: 'rose',
    name: 'Grandma Rose',
    role: 'hearing',
    roleLabel: 'Voice notes',
    blurb: 'Grandmother',
    color: '#8C2F52',
    initials: 'R',
  },
};

export const THREAD = {
  id: 'thread_alvarez',
  title: 'The Alvarez family',
  subtitle: 'Grandma Rose speaks. Mina signs. Everyone gets the note in their own language.',
};

// ---------------------------------------------------------------------------
// Sample clips used by the "Sign a note" demo flow.
// ---------------------------------------------------------------------------
export const SIGN_SAMPLES = [
  {
    id: 'sample_thanks',
    title: '“Thank you for the package, Grandma.”',
    durationSec: 9.4,
    confidence: 0.74,
    segments: [
      { id: 'seg_demo_t1', start: 0, end: 3.1, text: 'Thank you for the package, Grandma.' },
      { id: 'seg_demo_t2', start: 3.1, end: 6.4, text: 'I got it yesterday and I love it.' },
      { id: 'seg_demo_t3', start: 6.4, end: 9.4, text: 'I will call you tonight.' },
    ],
  },
  {
    id: 'sample_recipe',
    title: '“Can you send me the kimchi recipe?”',
    durationSec: 7.8,
    confidence: 0.71,
    segments: [
      { id: 'seg_demo_r1', start: 0, end: 3.6, text: 'Grandma, can you send me the kimchi recipe?' },
      { id: 'seg_demo_r2', start: 3.6, end: 7.8, text: 'I want to make it for my friends.' },
    ],
  },
  {
    id: 'sample_late',
    title: '“I’m running late — ten minutes.”',
    durationSec: 5.6,
    confidence: 0.77,
    segments: [
      { id: 'seg_demo_l1', start: 0, end: 2.4, text: 'I am running late.' },
      { id: 'seg_demo_l2', start: 2.4, end: 5.6, text: 'I will be there in ten minutes.' },
    ],
  },
];

// ---------------------------------------------------------------------------
// Sample voice notes used by the "Voice note" demo flow.
// ---------------------------------------------------------------------------
export const VOICE_SAMPLES = [
  {
    id: 'sample_lunch',
    title: '“Are you free for lunch on Saturday?”',
    durationSec: 8.6,
    segments: [
      { id: 'seg_demo_v1', start: 0, end: 2.4, text: 'Hey Mina, it is Grandma.' },
      { id: 'seg_demo_v2', start: 2.4, end: 5.8, text: 'Are you free for lunch on Saturday?' },
      { id: 'seg_demo_v3', start: 5.8, end: 8.6, text: 'We can try the new place on Main Street.' },
    ],
  },
  {
    id: 'sample_bowl',
    title: '“Bring the blue bowl back, please.”',
    durationSec: 6.2,
    segments: [
      { id: 'seg_demo_b1', start: 0, end: 2.2, text: 'Honey, do not forget the blue bowl.' },
      { id: 'seg_demo_b2', start: 2.2, end: 6.2, text: 'Please bring it back when you come over.' },
    ],
  },
  {
    id: 'sample_sunday',
    title: '“Sunday at noon works for me.”',
    durationSec: 7.4,
    segments: [
      { id: 'seg_demo_s1', start: 0, end: 2.6, text: 'Sunday at noon works for me.' },
      { id: 'seg_demo_s2', start: 2.6, end: 7.4, text: 'I will make the soup and you bring dessert.' },
    ],
  },
];

export function findSignSample(id) {
  return SIGN_SAMPLES.find((s) => s.id === id) || SIGN_SAMPLES[0];
}

export function findVoiceSample(id) {
  return VOICE_SAMPLES.find((s) => s.id === id) || VOICE_SAMPLES[0];
}

function sampleResult(sample, model) {
  const segments = normalizeSegments(sample.segments);
  return {
    text: segmentsToText(segments),
    segments,
    confidence: sample.confidence ?? null,
    model,
    durationSec: sample.durationSec ?? segmentsDuration(segments),
    srt: toSrt(segments),
  };
}

// ---------------------------------------------------------------------------
// The starting family thread (four notes, all simulated).
// ---------------------------------------------------------------------------
export function buildDemoNotes(now = Date.now()) {
  const hr = 3600 * 1000;
  const roseNote1 = sampleResult(VOICE_SAMPLES[0], 'slg.3.md');
  const minaNote1 = sampleResult(SIGN_SAMPLES[0], 'iris.5.glance');
  const roseNote2 = sampleResult(VOICE_SAMPLES[1], 'slg.3.md');
  const minaNote2 = sampleResult(SIGN_SAMPLES[1], 'iris.5.glance');

  return [
    {
      id: 'demo_note_1',
      authorId: 'rose',
      kind: 'voice',
      demo: true,
      createdAt: now - 26 * hr,
      text: roseNote1.text,
      segments: roseNote1.segments,
      durationSec: roseNote1.durationSec,
      model: 'slg.3.md',
      avatar: 'v2-subject-2',
      usage: { asrSeconds: roseNote1.durationSec, slgSeconds: roseNote1.durationSec },
      trace: demoTrace('voice'),
      feedback: {},
    },
    {
      id: 'demo_note_2',
      authorId: 'mina',
      kind: 'sign',
      demo: true,
      createdAt: now - 25.6 * hr,
      text: minaNote1.text,
      segments: minaNote1.segments,
      confidence: minaNote1.confidence,
      durationSec: minaNote1.durationSec,
      model: 'iris.5.glance',
      usage: { slrSeconds: minaNote1.durationSec, ttsSeconds: minaNote1.durationSec },
      trace: demoTrace('sign'),
      feedback: {},
    },
    {
      id: 'demo_note_3',
      authorId: 'rose',
      kind: 'voice',
      demo: true,
      createdAt: now - 2.2 * hr,
      text: roseNote2.text,
      segments: roseNote2.segments,
      durationSec: roseNote2.durationSec,
      model: 'slg.3.md',
      avatar: 'v2-subject-2',
      usage: { asrSeconds: roseNote2.durationSec, slgSeconds: roseNote2.durationSec },
      trace: demoTrace('voice'),
      feedback: {},
    },
    {
      id: 'demo_note_4',
      authorId: 'mina',
      kind: 'sign',
      demo: true,
      createdAt: now - 1.9 * hr,
      text: minaNote2.text,
      segments: minaNote2.segments,
      confidence: minaNote2.confidence,
      durationSec: minaNote2.durationSec,
      model: 'iris.5.glance',
      usage: { slrSeconds: minaNote2.durationSec, ttsSeconds: minaNote2.durationSec },
      trace: demoTrace('sign'),
      feedback: {},
    },
  ];
}

/** Example request traces shown on demo notes (marked simulated). */
export function demoTrace(flow, seconds = 0) {
  const ms = (n) => n;
  if (flow === 'sign') {
    return [
      { step: 'upload', label: 'Upload clip', method: 'POST', endpoint: '/v1/files', status: 201, ms: ms(412), requestId: 'req_demo_upload', detail: 'purpose=input', simulated: true },
      { step: 'verify', label: 'Check media', method: 'GET', endpoint: '/v1/files/file_demo', status: 200, ms: ms(380), requestId: 'req_demo_file', detail: 'status: ready', simulated: true },
      { step: 'translate', label: 'IRIS 5 reads the signs', method: 'POST', endpoint: '/v1/sign/translations', status: 202, ms: ms(214), requestId: 'req_demo_translate', detail: 'model: iris.5.glance · response_format: srt', simulated: true },
      { step: 'result', label: 'Transcript ready', method: 'GET', endpoint: '/v1/sign/translations/slrtx_demo', status: 200, ms: ms(1180), requestId: 'req_demo_result', detail: 'status: completed', simulated: true },
      { step: 'speak', label: 'Voice note (TTS)', method: 'POST', endpoint: '/v1/audio/speech', status: 200, ms: ms(96), requestId: 'req_demo_speech', detail: 'model: tts.1 · audio/mpeg', simulated: true },
    ];
  }
  return [
    { step: 'upload', label: 'Upload voice note', method: 'POST', endpoint: '/v1/files', status: 201, ms: ms(388), requestId: 'req_demo_upload', detail: 'purpose=input', simulated: true },
    { step: 'verify', label: 'Check audio', method: 'GET', endpoint: '/v1/files/file_demo', status: 200, ms: ms(340), requestId: 'req_demo_file', detail: 'status: ready', simulated: true },
    { step: 'transcribe', label: 'Speech to text', method: 'POST', endpoint: '/v1/audio/transcriptions', status: 202, ms: ms(198), requestId: 'req_demo_asr', detail: 'model: asr.1', simulated: true },
    { step: 'result', label: 'Transcript ready', method: 'GET', endpoint: '/v1/audio/transcriptions/asrtx_demo', status: 200, ms: ms(640), requestId: 'req_demo_result', detail: 'status: completed', simulated: true },
    { step: 'generate', label: 'Make signing video', method: 'POST', endpoint: '/v1/sign/generations', status: 202, ms: ms(205), requestId: 'req_demo_generate', detail: 'model: slg.3.md · avatar: v2-subject-2', simulated: true },
    { step: 'render', label: 'Avatar video ready', method: 'GET', endpoint: '/v1/sign/generations/slggen_demo', status: 200, ms: ms(1420), requestId: 'req_demo_render', detail: 'status: completed', simulated: true },
  ];
}

// ---------------------------------------------------------------------------
// DemoBackend — same methods as LiveBackend, but replayed from the samples.
// ---------------------------------------------------------------------------
let demoSeq = 0;
function demoId(prefix) {
  demoSeq += 1;
  return `${prefix}_demo_${String(demoSeq).padStart(3, '0')}`;
}

export class DemoBackend {
  constructor({ delayMs = DEMO_DELAYS, sleep, now = () => Date.now() } = {}) {
    this.mode = 'demo';
    this.isLive = false;
    this.delays = delayMs;
    this.sleep = sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = now;
  }

  _wait(i) {
    const ms = this.delays[Math.min(i, this.delays.length - 1)] ?? 0;
    return this.sleep(ms).then(() => ms);
  }

  /** Simulated IRIS 5 sign-language reading. Returns the chosen sample's transcript. */
  async readSigns({ source = {}, model = 'iris.5.glance', onStep = () => {} } = {}) {
    const sample = findSignSample(source.sampleId);
    const result = sampleResult(sample, model);
    const rid = () => `req_demo_${Math.random().toString(16).slice(2, 10)}`;

    onStep('upload', 'start');
    let ms = await this._wait(0);
    onStep('upload', 'done', { method: 'POST', endpoint: '/v1/files', status: 201, ms, requestId: rid(), detail: 'purpose=input · ' + (source.blob ? 'your clip' : 'sample clip'), simulated: true });

    onStep('verify', 'start');
    ms = await this._wait(1);
    onStep('verify', 'done', { method: 'GET', endpoint: '/v1/files/' + demoId('file'), status: 200, ms, requestId: rid(), detail: `status: ready · ${result.durationSec}s`, simulated: true });

    onStep('translate', 'start');
    ms = await this._wait(2);
    onStep('translate', 'done', { method: 'POST', endpoint: '/v1/sign/translations', status: 202, ms, requestId: rid(), detail: `model: ${model} · response_format: srt`, simulated: true });

    onStep('result', 'start');
    ms = await this._wait(3);
    onStep('result', 'done', { method: 'GET', endpoint: '/v1/sign/translations/' + demoId('slrtx'), status: 200, ms, requestId: rid(), detail: `status: completed · ${result.segments.length} segments`, simulated: true });

    return { ...result, translationId: demoId('slrtx'), usage: { inputSeconds: result.durationSec }, simulated: true };
  }

  /** Demo speech: the browser's own speech synthesis reads the text aloud. */
  async speak({ text, voice = 'default-female', onStep = () => {} } = {}) {
    onStep('speak', 'start');
    const ms = await this._wait(4);
    onStep('speak', 'done', { method: 'POST', endpoint: '/v1/audio/speech', status: 200, ms, requestId: `req_demo_${Math.random().toString(16).slice(2, 10)}`, detail: 'model: tts.1 · demo uses the browser voice', simulated: true });
    return { kind: 'browser', voice, text, simulated: true };
  }

  /** Simulated ASR for a voice note. */
  async transcribeVoice({ source = {}, onStep = () => {} } = {}) {
    const sample = findVoiceSample(source.sampleId);
    const result = sampleResult(sample, 'asr.1');
    const rid = () => `req_demo_${Math.random().toString(16).slice(2, 10)}`;
    let ms;

    if (source.blob) {
      onStep('upload', 'start');
      ms = await this._wait(0);
      onStep('upload', 'done', { method: 'POST', endpoint: '/v1/files', status: 201, ms, requestId: rid(), detail: 'purpose=input', simulated: true });
      onStep('verify', 'start');
      ms = await this._wait(1);
      onStep('verify', 'done', { method: 'GET', endpoint: '/v1/files/' + demoId('file'), status: 200, ms, requestId: rid(), detail: 'status: ready', simulated: true });
    }
    onStep('transcribe', 'start');
    ms = await this._wait(2);
    onStep('transcribe', 'done', { method: 'POST', endpoint: '/v1/audio/transcriptions', status: 202, ms, requestId: rid(), detail: 'model: asr.1', simulated: true });
    onStep('result', 'start');
    ms = await this._wait(3);
    onStep('result', 'done', { method: 'GET', endpoint: '/v1/audio/transcriptions/' + demoId('asrtx'), status: 200, ms, requestId: rid(), detail: `status: completed · ${result.segments.length} segments`, simulated: true });

    return { ...result, transcriptionId: demoId('asrtx'), usage: { inputSeconds: result.durationSec }, simulated: true };
  }

  /** Simulated signing-avatar generation. Returns timing for the caption preview. */
  async makeAvatarVideo({ text, segments, avatar = 'v2-subject-2', onStep = () => {} } = {}) {
    const segs = normalizeSegments(segments?.length ? segments : estimateSegments(text));
    const durationSec = segmentsDuration(segs);
    const rid = () => `req_demo_${Math.random().toString(16).slice(2, 10)}`;

    onStep('generate', 'start');
    let ms = await this._wait(2);
    onStep('generate', 'done', { method: 'POST', endpoint: '/v1/sign/generations', status: 202, ms, requestId: rid(), detail: `model: slg.3.md · avatar: ${avatar}`, simulated: true });
    onStep('render', 'start');
    ms = await this._wait(3);
    onStep('render', 'done', { method: 'GET', endpoint: '/v1/sign/generations/' + demoId('slggen'), status: 200, ms, requestId: rid(), detail: `status: completed · ${durationSec.toFixed(1)}s`, simulated: true });

    return {
      generationId: demoId('slggen'),
      avatar,
      segments: segs,
      durationSec,
      usage: { inputSeconds: durationSec },
      simulated: true,
    };
  }

  /** Demo feedback is acknowledged locally; live mode calls POST /v1/feedback. */
  async rateSegment({ segmentId, rating, correction } = {}) {
    return { ok: true, segmentId, rating, correction, simulated: true };
  }

  /** Demo has no account; usage is estimated locally from the notes. */
  async getUsageSummary() {
    return null;
  }
}
