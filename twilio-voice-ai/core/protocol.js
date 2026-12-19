// protocol.js — Twilio Conversation Relay wire protocol helpers.
// Reference: https://www.twilio.com/docs/voice/conversationrelay/websocket-messages
// These builders/parsers are pure and shared by the Node server, the tests and
// the browser simulator, so the simulator speaks the exact Twilio protocol.

/** Messages Twilio → our app ("incoming"). */
export const IN = {
  SETUP: 'setup',
  PROMPT: 'prompt',
  DTMF: 'dtmf',
  INTERRUPT: 'interrupt',
  INFO: 'info',
  ERROR: 'error',
};

/** Messages our app → Twilio ("outgoing"). */
export const OUT = {
  TEXT: 'text',
  PLAY: 'play',
  SEND_DIGITS: 'sendDigits',
  LANGUAGE: 'language',
  CONFIG: 'config',
  HINTS: 'hints',
  END: 'end',
};

export function parseIncoming(raw) {
  let msg;
  try {
    msg = typeof raw === 'string' ? JSON.parse(raw) : typeof Buffer !== 'undefined' && Buffer.isBuffer(raw) ? JSON.parse(String(raw)) : raw;
  } catch {
    return { type: 'invalid', raw: String(raw) };
  }
  if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return { type: 'invalid', raw };
  return msg;
}

/** A caller turn. `last` marks the end of the caller's turn. */
export function isFinalPrompt(msg) {
  return msg && msg.type === IN.PROMPT && msg.last !== false;
}

/**
 * Split text into speakable chunks at sentence boundaries so the first words
 * reach TTS as early as possible (Conversation Relay speaks each `text`
 * message as it arrives; `last: true` closes the talk cycle).
 */
export function splitForSpeech(text, maxLen = 220) {
  const clean = String(text || '')
    .replace(/\r/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return [];
  const sentences = clean.match(/[^.!?…]+[.!?…]+["')\]]*\s*|[^.!?…]+$/g) || [clean];
  const chunks = [];
  let buf = '';
  for (const s of sentences) {
    if ((buf + s).length > maxLen && buf) {
      chunks.push(buf.trim());
      buf = '';
    }
    if (s.length > maxLen) {
      // Hard-wrap a very long sentence on word boundaries.
      let rest = s.trim();
      while (rest.length > maxLen) {
        let cut = rest.lastIndexOf(' ', maxLen);
        if (cut < maxLen * 0.5) cut = maxLen;
        chunks.push(rest.slice(0, cut).trim());
        rest = rest.slice(cut).trim();
      }
      if (rest) buf = rest + ' ';
    } else {
      buf += s;
    }
  }
  if (buf.trim()) chunks.push(buf.trim());
  return chunks;
}

export function buildTextMessages(text, { chunkSize = 220, interruptible = true, preemptible = false, lang } = {}) {
  const chunks = splitForSpeech(text, chunkSize);
  return chunks.map((chunk, i) => {
    const m = { type: OUT.TEXT, token: `${chunk}${i < chunks.length - 1 ? ' ' : ''}`, last: i === chunks.length - 1, interruptible, preemptible };
    if (lang) m.lang = lang;
    return m;
  });
}

export function buildTextMessage(token, { last = true, interruptible = true, preemptible = false, lang } = {}) {
  const m = { type: OUT.TEXT, token, last, interruptible, preemptible };
  if (lang) m.lang = lang;
  return m;
}

export function buildPlayMessage(source, { loop = 1, interruptible = true, preemptible = false } = {}) {
  return { type: OUT.PLAY, source, loop, interruptible, preemptible };
}

export function buildSendDigits(digits) {
  return { type: OUT.SEND_DIGITS, digits: String(digits) };
}

export function buildLanguageSwitch({ ttsLanguage, transcriptionLanguage, hints }) {
  const m = { type: OUT.LANGUAGE };
  if (ttsLanguage) m.ttsLanguage = ttsLanguage;
  if (transcriptionLanguage) m.transcriptionLanguage = transcriptionLanguage;
  if (hints) m.hints = hints;
  return m;
}

export function buildConfig({ ttsLanguage, transcriptionLanguage, dtmfDetection, interruptible, hints, language } = {}) {
  const m = { type: OUT.CONFIG, session: {} };
  if (ttsLanguage) m.session.ttsLanguage = ttsLanguage;
  if (transcriptionLanguage) m.session.transcriptionLanguage = transcriptionLanguage;
  if (typeof dtmfDetection === 'boolean') m.session.dtmfDetection = dtmfDetection;
  if (interruptible) m.session.interruptible = interruptible;
  if (hints) m.session.hints = hints;
  if (language) m.language = language;
  return m;
}

export function buildEndMessage(handoffData) {
  const m = { type: OUT.END };
  if (handoffData !== undefined) m.handoffData = typeof handoffData === 'string' ? handoffData : JSON.stringify(handoffData);
  return m;
}

/**
 * Make text sound right when spoken: emails, URLs, currency signs, and long
 * digit strings. Keeps normal punctuation for pauses.
 */
export function ttsNormalize(text) {
  let t = String(text || '');
  // email → "name at domain dot com"
  t = t.replace(/([A-Za-z0-9._%+-]+)@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g, (_m, user, dom) => {
    const spokenUser = user.replace(/[._-]+/g, ' ');
    const spokenDom = dom.replace(/\./g, ' dot ').replace(/-/g, ' ');
    return `${spokenUser} at ${spokenDom}`;
  });
  // urls
  t = t.replace(/https?:\/\/[^\s)]+/g, (u) => u.replace(/^https?:\/\//, '').replace(/\//g, ' slash ').replace(/\./g, ' dot '));
  // $1,234.50 → "1,234 dollars 50 cents" (keep simple: "1,234.50 dollars")
  t = t.replace(/\$(\d[\d,]*(?:\.\d{1,2})?)/g, (_m, n) => `${n} dollars`);
  // markdown leftovers / brackets that TTS would read
  t = t.replace(/[*_`#>]/g, '');
  // case ids like IW-2041 → "I W 2041"
  t = t.replace(/\bIW-(\d+)\b/g, (_m, n) => `I W ${n}`);
  return t.replace(/\s+/g, ' ').trim();
}

/** Pretty one-line summary for the protocol trace shown in the demo UI. */
export function describeMessage(dir, msg) {
  if (!msg || typeof msg !== 'object') return { dir, type: 'invalid', text: String(msg) };
  switch (msg.type) {
    case IN.SETUP:
      return { dir, type: 'setup', text: `call ${msg.callSid || '?'} · from ${msg.from || '?'} · params ${JSON.stringify(msg.customParameters || {})}` };
    case IN.PROMPT:
      return { dir, type: 'prompt', text: `"${msg.voicePrompt || ''}"${msg.last === false ? ' (interim)' : ''}` };
    case IN.INTERRUPT:
      return { dir, type: 'interrupt', text: `caller barged in after "${msg.utteranceUntilInterrupt || ''}" (${msg.durationUntilInterruptMs || 0} ms)` };
    case IN.DTMF:
      return { dir, type: 'dtmf', text: `key ${msg.digit}` };
    case in_info():
      return { dir, type: msg.name || 'info', text: JSON.stringify(msg.value || {}) };
    case IN.ERROR:
      return { dir, type: 'error', text: msg.description || '' };
    case OUT.TEXT:
      return { dir, type: msg.last ? 'text · last' : 'text', text: msg.token };
    case OUT.END:
      return { dir, type: 'end', text: msg.handoffData || '' };
    default:
      return { dir, type: msg.type, text: JSON.stringify(msg).slice(0, 200) };
  }
}

function in_info() {
  return IN.INFO;
}
