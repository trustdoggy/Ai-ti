import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DemoBackend,
  PEOPLE,
  THREAD,
  SIGN_SAMPLES,
  VOICE_SAMPLES,
  buildDemoNotes,
  findSignSample,
  findVoiceSample,
  demoTrace,
} from '../js/demo.js';

const noSleep = () => Promise.resolve();

test('demo cast and thread exist and are labelled', () => {
  assert.equal(THREAD.id, 'thread_alvarez');
  assert.equal(PEOPLE.mina.role, 'deaf');
  assert.equal(PEOPLE.rose.role, 'hearing');
  assert.ok(SIGN_SAMPLES.length >= 3);
  assert.ok(VOICE_SAMPLES.length >= 3);
});

test('buildDemoNotes returns four simulated notes with complete transcripts', () => {
  const now = 1_800_000_000_000;
  const notes = buildDemoNotes(now);
  assert.equal(notes.length, 4);
  assert.deepEqual(notes.map((n) => n.kind), ['voice', 'sign', 'voice', 'sign']);
  assert.deepEqual(notes.map((n) => n.authorId), ['rose', 'mina', 'rose', 'mina']);
  for (const n of notes) {
    assert.equal(n.demo, true);
    assert.ok(n.segments.length >= 2);
    assert.ok(n.text.length > 10);
    assert.ok(n.durationSec > 0);
    assert.ok(Array.isArray(n.trace) && n.trace.length >= 4);
    assert.ok(n.trace.every((t) => t.simulated === true));
    assert.ok(n.createdAt < now);
    assert.deepEqual(n.feedback, {});
  }
  // chronological
  for (let i = 1; i < notes.length; i++) assert.ok(notes[i].createdAt >= notes[i - 1].createdAt);
  // sign notes carry usage for SLR + TTS; voice notes for ASR + SLG
  assert.ok(notes[1].usage.slrSeconds > 0 && notes[1].usage.ttsSeconds > 0);
  assert.ok(notes[0].usage.asrSeconds > 0 && notes[0].usage.slgSeconds > 0);
});

test('sample finders fall back to the first sample', () => {
  assert.equal(findSignSample('nope').id, SIGN_SAMPLES[0].id);
  assert.equal(findSignSample('sample_late').id, 'sample_late');
  assert.equal(findVoiceSample(undefined).id, VOICE_SAMPLES[0].id);
  assert.equal(findVoiceSample('sample_bowl').id, 'sample_bowl');
});

test('demoTrace has the shape the trace table expects', () => {
  for (const flow of ['sign', 'voice']) {
    for (const t of demoTrace(flow)) {
      assert.ok(t.label && t.method && t.endpoint.startsWith('/v1/'));
      assert.ok(Number.isInteger(t.status));
      assert.equal(t.simulated, true);
    }
  }
  assert.equal(demoTrace('sign')[2].endpoint, '/v1/sign/translations');
  assert.equal(demoTrace('voice').some((t) => t.endpoint === '/v1/sign/generations'), true);
});

test('DemoBackend.readSigns replays the chosen sample and reports every step', async () => {
  const backend = new DemoBackend({ sleep: noSleep });
  const steps = [];
  const res = await backend.readSigns({ source: { sampleId: 'sample_recipe' }, model: 'iris.5.view', onStep: (id, phase, data) => steps.push([id, phase, data]) });
  assert.equal(res.text, 'Grandma, can you send me the kimchi recipe? I want to make it for my friends.');
  assert.equal(res.segments.length, 2);
  assert.equal(res.model, 'iris.5.view');
  assert.equal(res.usage.inputSeconds, 7.8);
  assert.equal(res.simulated, true);
  assert.ok(res.translationId.startsWith('slrtx_demo_'));
  assert.ok(res.srt.includes('00:00:00,000 --> 00:00:03,600'));
  const order = steps.filter(([, phase]) => phase === 'done').map(([id]) => id);
  assert.deepEqual(order, ['upload', 'verify', 'translate', 'result']);
  const doneSteps = steps.filter(([, phase]) => phase === 'done');
  assert.equal(doneSteps[0][2].endpoint, '/v1/files');
  assert.equal(doneSteps[2][2].endpoint, '/v1/sign/translations');
  assert.match(doneSteps[2][2].detail, /model: iris\.5\.view/);
  assert.ok(doneSteps.every(([, , d]) => d.simulated === true && d.requestId.startsWith('req_demo_')));
});

test('DemoBackend.speak uses the browser voice', async () => {
  const backend = new DemoBackend({ sleep: noSleep });
  const steps = [];
  const res = await backend.speak({ text: 'Hello', voice: 'default-male', onStep: (id, phase) => steps.push(`${id}:${phase}`) });
  assert.equal(res.kind, 'browser');
  assert.deepEqual(steps, ['speak:start', 'speak:done']);
});

test('DemoBackend.transcribeVoice returns sample text; with a blob it also uploads', async () => {
  const backend = new DemoBackend({ sleep: noSleep });
  const done = [];
  const res = await backend.transcribeVoice({ source: { sampleId: 'sample_lunch' }, onStep: (id, phase) => phase === 'done' && done.push(id) });
  assert.equal(res.segments.length, 3);
  assert.equal(res.usage.inputSeconds, 8.6);
  assert.deepEqual(done, ['transcribe', 'result']);

  const done2 = [];
  const res2 = await backend.transcribeVoice({ source: { blob: new Blob(['x']), sampleId: 'sample_bowl' }, onStep: (id, phase) => phase === 'done' && done2.push(id) });
  assert.deepEqual(done2, ['upload', 'verify', 'transcribe', 'result']);
  assert.equal(res2.text, 'Honey, do not forget the blue bowl. Please bring it back when you come over.');
});

test('DemoBackend.makeAvatarVideo keeps given segments or estimates from text', async () => {
  const backend = new DemoBackend({ sleep: noSleep });
  const withSegs = await backend.makeAvatarVideo({
    text: 'Hello there.',
    segments: [
      { id: 'a', start: 0, end: 2, text: 'Hello' },
      { id: 'b', start: 2, end: 4, text: 'there.' },
    ],
    avatar: 'v2-subject-2',
  });
  assert.equal(withSegs.durationSec, 4);
  assert.equal(withSegs.segments.length, 2);
  assert.equal(withSegs.avatar, 'v2-subject-2');
  assert.ok(withSegs.generationId.startsWith('slggen_demo_'));

  const typed = await backend.makeAvatarVideo({ text: 'Sunday at noon works for me. I will bring dessert.' });
  assert.equal(typed.segments.length, 2);
  assert.ok(typed.durationSec > 0);
  assert.equal(typed.usage.inputSeconds, typed.durationSec);
});

test('DemoBackend.rateSegment acknowledges locally and getUsage is null in demo', async () => {
  const backend = new DemoBackend({ sleep: noSleep });
  const res = await backend.rateSegment({ segmentId: 'seg_demo_t1', rating: 'bad', correction: 'Thanks for the package.' });
  assert.equal(res.ok, true);
  assert.equal(res.simulated, true);
  assert.equal(await backend.getUsageSummary(), null);
  assert.equal(backend.isLive, false);
});
