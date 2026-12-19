import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KEYS,
  defaultSettings,
  loadSettings,
  saveSettings,
  forgetKey,
  serializeNoteForStorage,
  saveThread,
  loadThread,
  clearThread,
  newId,
} from '../js/store.js';

function memStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    dump: () => Object.fromEntries(map),
  };
}

test('defaults: demo mode, iris.5.glance, v2-subject-2', () => {
  const s = loadSettings(memStorage(), memStorage());
  assert.equal(s.mode, 'demo');
  assert.equal(s.model, 'iris.5.glance');
  assert.equal(s.avatar, 'v2-subject-2');
  assert.equal(s.voice, 'default-female');
  assert.equal(s.textScale, 1);
  assert.equal(s.apiKey, '');
  assert.deepEqual(defaultSettings(), defaultSettings()); // stable
});

test('remembered key lives in localStorage; a one-tab key lives in sessionStorage', () => {
  const local = memStorage();
  const session = memStorage();

  saveSettings(local, session, { ...defaultSettings(), mode: 'live', apiKey: 's8k_sk_abc', rememberKey: true });
  assert.equal(local.getItem(KEYS.key), 's8k_sk_abc');
  assert.equal(session.getItem(KEYS.sessionKey), null);
  let loaded = loadSettings(local, session);
  assert.equal(loaded.apiKey, 's8k_sk_abc');
  assert.equal(loaded.rememberKey, true);
  assert.equal(loaded.mode, 'live');
  // the key is never written inside the settings blob
  assert.ok(!local.getItem(KEYS.settings).includes('s8k_sk_abc'));

  saveSettings(local, session, { ...defaultSettings(), mode: 'live', apiKey: 's8k_pk_xyz', rememberKey: false });
  assert.equal(local.getItem(KEYS.key), null);
  assert.equal(session.getItem(KEYS.sessionKey), 's8k_pk_xyz');
  loaded = loadSettings(local, session);
  assert.equal(loaded.apiKey, 's8k_pk_xyz');
  assert.equal(loaded.rememberKey, false);
});

test('live mode without a key falls back to demo', () => {
  const local = memStorage();
  const session = memStorage();
  local.setItem(KEYS.settings, JSON.stringify({ mode: 'live' }));
  const s = loadSettings(local, session);
  assert.equal(s.mode, 'demo');
});

test('forgetKey removes both copies', () => {
  const local = memStorage();
  const session = memStorage();
  saveSettings(local, session, { ...defaultSettings(), apiKey: 's8k_sk_abc', rememberKey: true });
  forgetKey(local, session);
  assert.equal(local.getItem(KEYS.key), null);
  assert.equal(session.getItem(KEYS.sessionKey), null);
  assert.equal(loadSettings(local, session).apiKey, '');
});

test('text scale only accepts 100 / 125 / 150 %', () => {
  const local = memStorage();
  local.setItem(KEYS.settings, JSON.stringify({ textScale: 9 }));
  assert.equal(loadSettings(local, memStorage()).textScale, 1);
  local.setItem(KEYS.settings, JSON.stringify({ textScale: 1.25 }));
  assert.equal(loadSettings(local, memStorage()).textScale, 1.25);
});

test('serializeNoteForStorage strips transient media links but keeps text, segments and srt', () => {
  const note = {
    id: 'n1',
    text: 'Hello',
    segments: [{ id: 's1', start: 0, end: 1, text: 'Hello' }],
    srt: '1\n00:00:00,000 --> 00:00:01,000\nHello\n',
    clipUrl: 'blob:http://localhost/abc',
    audioUrl: 'blob:http://localhost/def',
    captionUrl: 'blob:http://localhost/ghi',
    videoUrl: 'https://storage.sign-speak.com/presigned?x=1',
    expiresAt: 123456,
    generationId: 'slggen_1',
    voiceBlob: new Blob(['x']),
  };
  const out = serializeNoteForStorage(note);
  assert.equal(out.clipUrl, undefined);
  assert.equal(out.audioUrl, undefined);
  assert.equal(out.captionUrl, undefined);
  assert.equal(out.videoUrl, undefined);
  assert.equal(out.voiceBlob, undefined);
  assert.equal(out.mediaExpired, true);
  assert.equal(out.generationId, 'slggen_1');
  assert.equal(out.text, 'Hello');
  assert.equal(out.segments.length, 1);
  assert.ok(out.srt.startsWith('1\n'));
  // the original object is untouched
  assert.equal(note.clipUrl, 'blob:http://localhost/abc');
});

test('serializeNoteForStorage keeps a non-expiring video url', () => {
  const out = serializeNoteForStorage({ id: 'n2', segments: [], videoUrl: 'https://example.com/a.mp4' });
  assert.equal(out.videoUrl, 'https://example.com/a.mp4');
  assert.equal(out.mediaExpired, undefined);
});

test('thread round-trips through storage and tolerates corrupt data', () => {
  const local = memStorage();
  const notes = [
    { id: 'a', segments: [], text: 'one', clipUrl: 'blob:x' },
    { id: 'b', segments: [{ id: 's', start: 0, end: 1, text: 'two' }], text: 'two' },
  ];
  assert.equal(saveThread(local, notes), true);
  const loaded = loadThread(local);
  assert.equal(loaded.length, 2);
  assert.equal(loaded[0].clipUrl, undefined);
  assert.equal(loaded[1].segments[0].text, 'two');

  local.setItem(KEYS.thread, '{not json');
  assert.equal(loadThread(local), null);
  local.setItem(KEYS.thread, JSON.stringify([{ nope: true }]));
  assert.deepEqual(loadThread(local), []);

  clearThread(local);
  assert.equal(loadThread(local), null);
});

test('newId returns distinct, prefixed ids', () => {
  const ids = new Set(Array.from({ length: 200 }, () => newId('note')));
  assert.equal(ids.size, 200);
  for (const id of ids) assert.ok(id.startsWith('note_'));
});
