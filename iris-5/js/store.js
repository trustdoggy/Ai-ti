// Small persistence helpers. Everything stays in the browser: settings and the
// text of notes live in localStorage; an API key lives in localStorage when the
// user ticks "remember", otherwise only in sessionStorage for this tab.

import { DEFAULT_SETTINGS } from './config.js';

export const KEYS = {
  settings: 'handnote.settings.v1',
  key: 'handnote.key.v1',
  sessionKey: 'handnote.key.session.v1',
  thread: 'handnote.thread.v1',
};

function safeGet(storage, key) {
  try {
    return storage?.getItem ? storage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeSet(storage, key, value) {
  try {
    storage?.setItem?.(key, value);
    return true;
  } catch {
    return false;
  }
}

function safeRemove(storage, key) {
  try {
    storage?.removeItem?.(key);
  } catch {
    /* ignore */
  }
}

export function defaultSettings() {
  return { ...DEFAULT_SETTINGS };
}

/** Read settings; fills defaults, moves the key between storages, and falls back to demo without a key. */
export function loadSettings(storage, session = null) {
  let stored = {};
  const raw = safeGet(storage, KEYS.settings);
  if (raw) {
    try {
      stored = JSON.parse(raw) || {};
    } catch {
      stored = {};
    }
  }
  const settings = { ...defaultSettings(), ...stored };
  const saved = safeGet(storage, KEYS.key);
  const sessionSaved = safeGet(session, KEYS.sessionKey);
  if (saved) {
    settings.apiKey = saved;
    settings.rememberKey = true;
  } else if (sessionSaved) {
    settings.apiKey = sessionSaved;
    settings.rememberKey = false;
  } else {
    settings.apiKey = '';
  }
  if (settings.mode === 'live' && !settings.apiKey) settings.mode = 'demo';
  if (!['demo', 'live'].includes(settings.mode)) settings.mode = 'demo';
  const scale = Number(settings.textScale);
  settings.textScale = [1, 1.25, 1.5].includes(scale) ? scale : 1;
  return settings;
}

/** Persist settings. The key goes to localStorage only when "remember" is ticked. */
export function saveSettings(storage, session, settings) {
  const { apiKey, ...rest } = settings;
  safeSet(storage, KEYS.settings, JSON.stringify(rest));
  if (apiKey) {
    if (settings.rememberKey) {
      safeSet(storage, KEYS.key, apiKey);
      safeRemove(session, KEYS.sessionKey);
    } else {
      safeSet(session, KEYS.sessionKey, apiKey);
      safeRemove(storage, KEYS.key);
    }
  } else {
    safeRemove(storage, KEYS.key);
    safeRemove(session, KEYS.sessionKey);
  }
}

export function forgetKey(storage, session) {
  safeRemove(storage, KEYS.key);
  safeRemove(session, KEYS.sessionKey);
}

/** Strip transient media links before a note goes into localStorage. */
export function serializeNoteForStorage(note) {
  const copy = { ...note };
  if (typeof copy.clipUrl === 'string' && copy.clipUrl.startsWith('blob:')) delete copy.clipUrl;
  if (typeof copy.audioUrl === 'string' && copy.audioUrl.startsWith('blob:')) delete copy.audioUrl;
  if (typeof copy.captionUrl === 'string' && copy.captionUrl.startsWith('blob:')) delete copy.captionUrl;
  if (copy.videoUrl) {
    // Presigned URLs expire; keep the generation id so live mode can refresh it.
    if (copy.expiresAt || String(copy.videoUrl).startsWith('blob:')) {
      delete copy.videoUrl;
      copy.mediaExpired = true;
    }
  }
  delete copy.voiceBlob;
  return copy;
}

export function saveThread(storage, notes) {
  if (!storage || !Array.isArray(notes)) return false;
  return safeSet(storage, KEYS.thread, JSON.stringify(notes.map(serializeNoteForStorage)));
}

/** Returns the stored notes, or null when there is nothing usable. */
export function loadThread(storage) {
  const raw = safeGet(storage, KEYS.thread);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.filter((n) => n && typeof n.id === 'string' && Array.isArray(n.segments));
  } catch {
    return null;
  }
}

export function clearThread(storage) {
  safeRemove(storage, KEYS.thread);
}

let seq = 0;
/** Unique enough id for a new note. */
export function newId(prefix = 'note') {
  seq += 1;
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${seq.toString(36)}_${rand}`;
}
