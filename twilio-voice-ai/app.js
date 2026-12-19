// app.js — In Writing browser simulator.
// The browser plays the role Twilio normally plays: it sends Conversation
// Relay JSON messages (setup / prompt / interrupt / dtmf) into the real
// AgentSession and speaks the `text` tokens it gets back.

import { AgentSession } from './core/agent.js';
import { ScriptedBrain } from './core/brain.js';
import { publicCase } from './core/cases.js';
import { money, paymentLabel } from './core/letter.js';

const $ = (id) => document.getElementById(id);
const STORE_KEY = 'iw_demo_store_v1';

/* ───────────────────────── storage + delivery (simulated) ───────────────────────── */

class BrowserWorld {
  constructor() {
    this.data = this.load();
  }
  load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) return { nextId: 2041, cases: {}, scheduled: [], log: [], outbox: [], ...JSON.parse(raw) };
    } catch {
      /* ignore */
    }
    return { nextId: 2041, cases: {}, scheduled: [], log: [], outbox: [] };
  }
  persist() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(this.data));
    } catch {
      /* ignore */
    }
  }
  reset() {
    try {
      localStorage.removeItem(STORE_KEY);
    } catch {
      /* ignore */
    }
  }
  now() {
    return new Date();
  }
  async nextCaseId() {
    const id = `IW-${this.data.nextId++}`;
    this.persist();
    return id;
  }
  async getCase(id) {
    return this.data.cases[id] ? JSON.parse(JSON.stringify(this.data.cases[id])) : null;
  }
  async saveCase(c) {
    this.data.cases[c.id] = JSON.parse(JSON.stringify(c));
    this.persist();
    return c;
  }
  async findOpenCaseByPhone(phone) {
    const list = Object.values(this.data.cases).filter((c) => c.phone === phone && ['sent', 'escalated', 'followup_due'].includes(c.status));
    list.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    return list[0] ? JSON.parse(JSON.stringify(list[0])) : null;
  }
  async scheduleCall(item) {
    const rec = { id: `sch_${Date.now()}`, ...item, status: 'pending', createdAt: this.now().toISOString() };
    this.data.scheduled.push(rec);
    this.persist();
    return rec;
  }
  async sendEmail(msg) {
    const rec = { id: `mail_${Date.now()}`, kind: msg.kind, to: msg.to, cc: msg.cc, subject: msg.subject, text: msg.text, html: msg.html, mode: 'simulated', at: this.now().toISOString() };
    this.data.outbox.unshift(rec);
    this.persist();
    return rec;
  }
  async sendSms(msg) {
    const rec = { id: `sms_${Date.now()}`, kind: msg.kind || 'sms', to: msg.to, body: msg.body, mode: 'simulated', at: this.now().toISOString() };
    this.data.outbox.unshift(rec);
    this.persist();
    return rec;
  }
}

/* ───────────────────────── speech output ───────────────────────── */

const speech = {
  enabled: true,
  utterance: null,
  speaking: false,
  voice: null,
  pickVoice() {
    if (!('speechSynthesis' in window)) return null;
    const voices = speechSynthesis.getVoices();
    if (!voices.length) return null;
    const pref =
      voices.find((v) => v.lang === 'en-US' && /Samantha|Aria|Jenny|Google US English|Microsoft Aria/i.test(v.name)) ||
      voices.find((v) => v.lang === 'en-US' && v.localService) ||
      voices.find((v) => v.lang === 'en-US') ||
      voices.find((v) => v.lang.startsWith('en'));
    return pref || null;
  },
  stop() {
    try {
      speechSynthesis.cancel();
    } catch {
      /* ignore */
    }
    this.speaking = false;
  },
  speak(text, onDone) {
    let done = false;
    let guard = null;
    const finish = () => {
      if (done) return;
      done = true;
      if (guard) clearTimeout(guard);
      this.speaking = false;
      onDone?.();
    };
    const estimate = Math.min(12000, 700 + String(text || '').split(/\s+/).length * 210);
    if (typeof window !== 'undefined' && window.__IW_FAST__) {
      setTimeout(finish, 20);
      return;
    }
    if (!this.enabled || !('speechSynthesis' in window)) {
      setTimeout(finish, Math.min(9000, 500 + String(text || '').split(/\s+/).length * 190));
      return;
    }
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text.replace(/\[[^\]]+\]/g, ''));
      const v = this.voice || this.pickVoice();
      if (v) {
        this.voice = v;
        u.voice = v;
        u.lang = v.lang;
      }
      u.rate = 1.04;
      u.pitch = 1.0;
      u.onend = () => finish();
      u.onerror = () => finish();
      this.utterance = u;
      this.speaking = true;
      speechSynthesis.speak(u);
      // Some browsers (and headless test runs) never fire onend: never hang the call.
      guard = setTimeout(() => {
        try {
          speechSynthesis.cancel();
        } catch {
          /* ignore */
        }
        finish();
      }, estimate + 2200);
    } catch {
      finish();
    }
  },
};
if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = () => (speech.voice = speech.pickVoice());

/* ───────────────────────── the Twilio side, simulated ───────────────────────── */

class SimTwilio {
  constructor({ world, onUi, onEnded }) {
    this.world = world;
    this.onUi = onUi;
    this.onEnded = onEnded;
    this.sessionId = `VX${Math.random().toString(16).slice(2).padEnd(12, '0')}`;
    this.callSid = `CA${Math.random().toString(16).slice(2).padEnd(12, '0')}`;
    this.buffer = '';
    this.pendingEnd = null;
    this.ended = false;
    this.session = null;
  }

  async start({ mode = 'intake', caseId = null, phone = '+15550104247' } = {}) {
    this.buffer = '';
    this.pendingEnd = null;
    this.ended = false;
    const session = new AgentSession({
      world: this.world,
      brain: new ScriptedBrain(),
      sink: (msg) => this.fromAgent(msg),
      onEvent: (ev) => this.onUi(ev),
      timing: { endDelayMs: 1600, silenceRepromptMs: 0 },
      greeting: undefined,
    });
    this.session = session;
    const params = { mode };
    if (caseId) params.caseId = caseId;
    await session.handleMessage({ type: 'setup', sessionId: this.sessionId, callSid: this.callSid, accountSid: 'ACdemo', from: phone, to: '+15550104247', callType: 'PSTN', direction: mode === 'followup' ? 'outbound-api' : 'inbound', customParameters: params });
    // Twilio would already be speaking welcomeGreeting; mirror that here.
    if (session.opening) {
      this.onUi({ channel: 'speaking', on: true });
      speech.speak(session.opening, () => {
        this.onUi({ channel: 'speaking', on: false });
        if (this.pendingEnd) this.finishEnd();
      });
    }
    return session;
  }

  /** Twilio → app: a final transcript from the caller. */
  async callerSays(text) {
    if (this.ended) return;
    if (speech.speaking) {
      // Barge-in: Twilio sends `interrupt` before the new prompt.
      this.sendToSession({ type: 'interrupt', utteranceUntilInterrupt: this.buffer.slice(-60), durationUntilInterruptMs: 900 });
      speech.stop();
      this.onUi({ channel: 'speaking', on: false });
      if (this.buffer.trim()) this.flushBuffer('interrupted');
    }
    this.sendToSession({ type: 'prompt', voicePrompt: text, last: true });
  }

  async interrupt() {
    if (this.ended || !speech.speaking) return;
    this.sendToSession({ type: 'interrupt', utteranceUntilInterrupt: this.buffer.slice(-60), durationUntilInterruptMs: 1200 });
    speech.stop();
    this.onUi({ channel: 'speaking', on: false });
    this.flushBuffer('interrupted');
  }

  async sendDtmf(digit) {
    this.sendToSession({ type: 'dtmf', digit });
  }

  sendToSession(msg) {
    this.onUi({ channel: 'relay', dir: 'in', type: msg.type, text: describeIn(msg), raw: msg });
    this.session?.handleMessage(msg);
  }

  /** app → Twilio: handle tokens, end, language. */
  fromAgent(msg) {
    this.onUi({ channel: 'relay', dir: 'out', type: msg.type, text: describeOut(msg), raw: msg });
    if (msg.type === 'text') {
      this.buffer += msg.token;
      if (msg.last) this.flushBuffer('complete');
    } else if (msg.type === 'play') {
      this.flushBuffer('complete');
    } else if (msg.type === 'end') {
      this.pendingEnd = msg;
      if (!speech.speaking) this.finishEnd();
    }
  }

  async flushBuffer(kind) {
    const text = this.buffer.trim();
    this.buffer = '';
    if (!text) return;
    this.onUi({ channel: 'agent_line', text, kind });
    if (this.ended) return;
    this.onUi({ channel: 'speaking', on: true });
    speech.speak(text, () => {
      this.onUi({ channel: 'speaking', on: false });
      if (this.pendingEnd) this.finishEnd();
    });
  }

  async finishEnd() {
    if (this.ended) return;
    this.ended = true;
    const endMsg = this.pendingEnd;
    this.pendingEnd = null;
    await this.session?.close({ endedBy: 'twiml_end' });
    this.onEnded(endMsg, this.session);
  }
}

function describeIn(msg) {
  if (msg.type === 'setup') return `call ${msg.callSid} · from ${msg.from} · params ${JSON.stringify(msg.customParameters)}`;
  if (msg.type === 'prompt') return `"${msg.voicePrompt}" (last=${msg.last})`;
  if (msg.type === 'interrupt') return `caller barged in after "${msg.utteranceUntilInterrupt || ''}"`;
  if (msg.type === 'dtmf') return `key ${msg.digit}`;
  return JSON.stringify(msg).slice(0, 160);
}
function describeOut(msg) {
  if (msg.type === 'text') return `${JSON.stringify(msg.token)} last=${msg.last}`;
  if (msg.type === 'end') return `handoff ${msg.handoffData || ''}`;
  if (msg.type === 'language') return JSON.stringify(msg);
  return JSON.stringify(msg).slice(0, 160);
}

/* ───────────────────────── UI ───────────────────────── */

const world = new BrowserWorld();
let bridge = null;
let activeSession = null;
let toolCount = 0;
let outboxCount = 0;
let lastRules = null;
let callStart = null;
let timerHandle = null;
let pendingFollowupCase = null;
let gotAgentLine = false;
const seenFields = {};

const el = {
  phone: $('phone'),
  callState: $('call-state'),
  callTimer: $('call-timer'),
  transcript: $('transcript'),
  typing: $('typing'),
  typingLabel: $('typing-label'),
  inputRow: $('input-row'),
  say: $('say'),
  btnCall: $('btn-call'),
  btnSend: $('btn-send'),
  interruptRow: $('interrupt-row'),
  btnInterrupt: $('btn-interrupt'),
  btnHangup: $('btn-hangup'),
  chips: $('chips'),
  bannerMode: $('banner-mode'),
  caseNo: $('case-no'),
  stamp: $('stamp'),
  fields: $('fields'),
  ruleCard: $('rule-card'),
  ruleList: $('rule-list'),
  letterBar: $('letter-bar'),
  btnLetter: $('btn-letter'),
  letterMeta: $('letter-meta'),
  timeline: $('timeline'),
  tools: $('tools'),
  toolCount: $('tool-count'),
  outbox: $('outbox'),
  outboxCount: $('outbox-count'),
  followupPanel: $('followup-panel'),
  btnFollowup: $('btn-followup'),
  liveLine: $('live-line'),
  livePhone: $('live-phone'),
  liveOutbound: $('live-outbound'),
  wireToggle: $('wire-toggle'),
  wireBody: $('wire-body'),
  wireList: $('wire-list'),
  modal: $('modal'),
  modalKicker: $('modal-kicker'),
  modalTitle: $('modal-title'),
  modalBody: $('modal-body'),
  modalMeta: $('modal-meta'),
  btnSound: $('btn-sound'),
  btnReset: $('btn-reset'),
  pillBrain: $('pill-brain'),
  pillLine: $('pill-line'),
};

function addBubble(role, text) {
  const div = document.createElement('div');
  div.className = `bubble ${role}`;
  if (role === 'agent') {
    const who = document.createElement('span');
    who.className = 'who';
    who.textContent = 'In Writing';
    div.appendChild(who);
  } else if (role === 'caller') {
    const who = document.createElement('span');
    who.className = 'who';
    who.textContent = 'You';
    div.appendChild(who);
  }
  div.appendChild(document.createTextNode(text));
  el.transcript.appendChild(div);
  el.transcript.scrollTop = el.transcript.scrollHeight;
}

function addSystem(text) {
  const div = document.createElement('div');
  div.className = 'bubble system';
  div.textContent = text;
  el.transcript.appendChild(div);
  el.transcript.scrollTop = el.transcript.scrollHeight;
}

function addWire(dir, type, text) {
  const li = document.createElement('li');
  li.className = dir === 'in' ? 'in' : 'out';
  const arrow = document.createElement('span');
  arrow.className = 'arrow';
  arrow.textContent = dir === 'in' ? '↓' : '↑';
  const typ = document.createElement('span');
  typ.className = 'typ';
  typ.textContent = type;
  const txt = document.createElement('span');
  txt.className = 'txt';
  txt.textContent = text;
  li.append(arrow, typ, txt);
  el.wireList.appendChild(li);
  el.wireList.scrollTop = el.wireList.scrollHeight;
}

const TOOL_LABELS = {
  update_case: 'Saved facts to the case file',
  lookup_company: 'Looked up where the complaint goes',
  get_rules: 'Found the consumer rules that apply',
  file_complaint: 'Filed the complaint',
  escalate_case: 'Sent the escalation',
  resolve_case: 'Closed the case as resolved',
  get_case_status: 'Read the case file',
  send_sms: 'Sent an SMS',
  set_language: 'Switched language',
  end_call: 'Scheduled the hang-up',
};

function addTool(name, args, result) {
  toolCount += 1;
  el.toolCount.textContent = String(toolCount);
  const li = document.createElement('li');
  if (result && result.ok === false) li.className = 'err';
  const head = document.createElement('div');
  const code = document.createElement('code');
  code.textContent = name;
  head.append(code, document.createTextNode(' — ' + (TOOL_LABELS[name] || 'Action')));
  li.appendChild(head);
  const res = document.createElement('span');
  res.className = 'res';
  res.textContent = summarizeResult(name, args, result);
  li.appendChild(res);
  el.tools.appendChild(li);
  el.tools.scrollTop = el.tools.scrollHeight;
}

function summarizeResult(name, args, result) {
  if (!result) return '';
  if (result.ok === false) return `failed: ${result.error || 'error'}`;
  switch (name) {
    case 'update_case':
      return result.changed?.length ? `fields: ${result.changed.join(', ')}` : 'no change';
    case 'lookup_company':
      return `${result.complaintEmail}${result.known ? '' : ' (not in registry — placeholder)'}`;
    case 'get_rules':
      return `${result.rules?.length || 0} rules · next: ${result.escalation?.[0]?.title || '—'}`;
    case 'file_complaint':
      return `case ${result.caseId || ''} · emailed ${result.sentTo || ''} · reply by ${result.deadlineText || ''} · callback ${result.followUpText || ''}`;
    case 'escalate_case':
      return `to ${result.escalatedTo || ''}`;
    case 'resolve_case':
      return `status ${result.status}`;
    case 'send_sms':
      return `to ${args?.to || 'caller'}`;
    default:
      return '';
  }
}

function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}
function fmtTime(iso) {
  const d = new Date(iso);
  return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
}

function renderCase(pc) {
  if (!pc) return;
  el.caseNo.textContent = pc.id;
  const statusMap = { intake: 'INTAKE', sent: 'SENT', followup_due: 'FOLLOW-UP', escalated: 'ESCALATED', resolved: 'RESOLVED', closed: 'CLOSED' };
  el.stamp.textContent = statusMap[pc.status] || pc.status.toUpperCase();
  el.stamp.dataset.status = pc.status;

  const values = {
    claimLabel: pc.claimLabel,
    companyName: pc.companyName,
    amountText: pc.amount != null ? money(pc.amount, pc.currency) : null,
    when: pc.when,
    paymentMethod: pc.paymentMethod ? paymentLabel(pc.paymentMethod) : null,
    region: pc.region,
    narrative: pc.narrative,
    desiredOutcome: pc.desiredOutcome,
    claimantName: pc.claimantName,
    email: pc.email,
    deadlineText: pc.responseDeadline ? fmtDate(pc.responseDeadline) : null,
    followUpText: pc.followUpAt && pc.status !== 'resolved' ? `${fmtDate(pc.followUpAt)} (outbound call)` : null,
  };
  for (const [k, v] of Object.entries(values)) {
    const span = el.fields.querySelector(`[data-k="${k}"]`);
    if (!span) continue;
    const text = v || '—';
    if (span.textContent !== text) {
      span.textContent = text;
      if (v && seenFields[k] !== String(v)) {
        span.dataset.filled = 'true';
        seenFields[k] = String(v);
        setTimeout(() => delete span.dataset.filled, 500);
      }
    }
  }

  // timeline
  el.timeline.innerHTML = '';
  for (const t of pc.timeline || []) {
    const li = document.createElement('li');
    const time = document.createElement('time');
    time.textContent = fmtTime(t.at);
    const span = document.createElement('span');
    span.textContent = t.detail || t.event;
    li.append(time, span);
    el.timeline.appendChild(li);
  }
  el.timeline.scrollTop = el.timeline.scrollHeight;

  // letter
  if (pc.letter && pc.status !== 'intake') {
    el.letterBar.hidden = false;
    el.letterMeta.textContent = `to ${pc.letter.to} · sent ${fmtTime(pc.sentAt)} · reply due ${fmtDate(pc.responseDeadline)}`;
  } else {
    el.letterBar.hidden = true;
  }

  // outbox
  const items = pc.outbox || [];
  if (items.length !== outboxCount) {
    outboxCount = items.length;
    el.outboxCount.textContent = String(items.length);
    el.outbox.innerHTML = '';
    for (const m of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mail' + (String(m.kind).startsWith('sms') ? ' sms' : '');
      const to = document.createElement('div');
      to.className = 'to';
      to.textContent = (m.kind === 'sms_receipt' || m.kind === 'sms' || m.kind === 'sms_update' ? 'SMS → ' : 'Email → ') + m.to;
      const subj = document.createElement('span');
      subj.className = 'subj';
      subj.textContent = m.kind === 'sms_receipt' || m.kind === 'sms' || m.kind === 'sms_update' ? m.body || m.subject : m.subject || '';
      const meta = document.createElement('div');
      meta.className = 'meta';
      meta.textContent = `${m.mode === 'simulated' ? 'browser outbox' : m.mode} · ${fmtTime(m.at)}`;
      btn.append(to, subj, meta);
      btn.addEventListener('click', () => openOutboxItem(m, pc));
      el.outbox.appendChild(btn);
    }
  }
  if (!items.length) el.outbox.innerHTML = '<div class="empty">Nothing sent yet. Confirm the case on the call and the letter lands here.</div>';

  // follow-up play button
  if (pc.sentAt && ['sent', 'followup_due'].includes(pc.status)) {
    el.followupPanel.hidden = false;
    pendingFollowupCase = pc.id;
  } else {
    el.followupPanel.hidden = true;
  }
}

function openOutboxItem(m, pc) {
  const isSms = String(m.kind).startsWith('sms');
  if (isSms) {
    el.modalKicker.textContent = 'SMS receipt';
    el.modalTitle.textContent = `To ${m.to}`;
    el.modalBody.textContent = m.body || '';
    el.modalMeta.textContent = `${m.mode === 'simulated' ? 'browser outbox' : m.mode} · ${fmtTime(m.at)}`;
  } else if (m.kind === 'escalation' && pc.escalation?.letter) {
    el.modalKicker.textContent = 'Escalation letter';
    el.modalTitle.textContent = pc.escalation.letter.subject;
    el.modalBody.textContent = pc.escalation.letter.body;
    el.modalMeta.textContent = `target: ${pc.escalation.step?.title || ''} · ${fmtTime(m.at)}`;
  } else if (pc.letter) {
    el.modalKicker.textContent = 'Written complaint';
    el.modalTitle.textContent = pc.letter.subject;
    el.modalBody.textContent = pc.letter.body;
    el.modalMeta.textContent = `to ${pc.letter.to}${pc.letter.cc ? ` · cc ${pc.letter.cc}` : ''} · ${fmtTime(m.at)}`;
  }
  el.modal.hidden = false;
}

function setCallState(state, label) {
  el.phone.classList.toggle('on', state === 'on' || state === 'listening' || state === 'speaking');
  el.phone.classList.toggle('speaking', state === 'speaking');
  el.phone.classList.toggle('listening', state === 'listening');
  el.phone.classList.toggle('ended', state === 'ended');
  el.callState.textContent = label;
}

function startTimer() {
  callStart = Date.now();
  clearInterval(timerHandle);
  timerHandle = setInterval(() => {
    const s = Math.floor((Date.now() - callStart) / 1000);
    el.callTimer.textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }, 500);
}

function onUi(ev) {
  if (ev.channel === 'transcript') {
    // Agent replies are shown when their final token arrives (agent_line), so
    // only the opening greeting (which has no tokens) is drawn from transcript.
    if (ev.role === 'agent' && gotAgentLine) {
      if (ev.case) renderCase(ev.case);
      return;
    }
    if (!(ev.role === 'agent' && !ev.text)) addBubble(ev.role, ev.text);
    if (ev.case) renderCase(ev.case);
    return;
  }
  if (ev.channel === 'agent_line') {
    // Streamed tokens complete: show the bubble (transcript event is not sent for streamed LLM text).
    gotAgentLine = true;
    addBubble('agent', ev.kind === 'interrupted' ? `${ev.text} …` : ev.text);
    el.typing.hidden = true;
    if (ev.case) renderCase(ev.case);
    return;
  }
  if (ev.channel === 'relay') {
    addWire(ev.dir, ev.type, ev.text);
    if (ev.dir === 'out' && ev.type === 'end') {
      el.typing.hidden = true;
    }
    return;
  }
  if (ev.channel === 'tool') {
    addTool(ev.name, ev.args, ev.result);
    if (ev.name === 'get_rules' && ev.result?.rules) {
      lastRules = ev.result;
      el.ruleCard.hidden = false;
      el.ruleList.innerHTML = '';
      for (const r of ev.result.rules.slice(0, 3)) {
        const div = document.createElement('div');
        div.className = 'rule-item';
        const b = document.createElement('b');
        b.textContent = r.name;
        div.append(b, document.createTextNode(` — ${r.plain}`));
        el.ruleList.appendChild(div);
      }
    }
    if (ev.name === 'end_call') {
      el.typingLabel.textContent = 'finishing the call…';
    }
    if (ev.case) renderCase(ev.case);
    return;
  }
  if (ev.channel === 'speaking') {
    if (ev.on) el.typing.hidden = true;
    setCallState(ev.on ? 'speaking' : 'listening', ev.on ? 'Agent speaking…' : 'Your turn');
    return;
  }
  if (ev.channel === 'system') {
    if (/new case/i.test(ev.text) || /silent/i.test(ev.text) || /switching/i.test(ev.text)) addSystem(ev.text);
    return;
  }
  if (ev.channel === 'error') {
    addSystem('error: ' + ev.text);
    return;
  }
}

function setInCallUi(on) {
  el.btnCall.disabled = on;
  el.inputRow.hidden = !on;
  el.interruptRow.hidden = !on;
  el.chips.style.display = on ? 'none' : 'flex';
  el.btnCall.textContent = on ? 'On the line…' : 'Start demo call';
}

async function startCall(opts = {}) {
  if (bridge && !bridge.ended) return;
  el.transcript.innerHTML = '';
  el.typing.hidden = true;
  el.wireList.innerHTML = '';
  toolCount = 0;
  outboxCount = -1;
  lastRules = null;
  gotAgentLine = false;
  el.toolCount.textContent = '0';
  el.outboxCount.textContent = '0';
  for (const k of Object.keys(seenFields)) delete seenFields[k];
  el.tools.innerHTML = '';
  el.outbox.innerHTML = '';
  el.ruleCard.hidden = true;
  el.followupPanel.hidden = true;
  el.caseNo.textContent = '—';
  el.stamp.textContent = 'NEW';
  el.stamp.dataset.status = 'none';
  el.fields.querySelectorAll('span').forEach((s) => (s.textContent = s.dataset.k === 'region' ? 'US' : '—'));
  el.timeline.innerHTML = '';

  setInCallUi(true);
  setCallState('on', 'Connecting…');
  el.callTimer.textContent = '00:00';
  startTimer();

  if (opts.mode === 'followup') {
    el.bannerMode.hidden = false;
    el.bannerMode.textContent = `Outbound follow-up call · case ${opts.caseId}`;
  } else {
    el.bannerMode.hidden = true;
  }

  bridge = new SimTwilio({
    world,
    onUi,
    onEnded: (endMsg) => {
      clearInterval(timerHandle);
      setInCallUi(false);
      setCallState('ended', 'Call ended');
      speech.stop();
      try {
        const data = endMsg?.handoffData ? JSON.parse(endMsg.handoffData) : {};
        if (data.caseId) addSystem(`call ended · case ${data.caseId}`);
      } catch {
        addSystem('call ended');
      }
      const c = activeSession?.case;
      if (c) const_persistAndRender(c);
      el.say.focus();
    },
  });
  activeSession = await bridge.start(opts);
  const pc = publicCase(activeSession.case);
  renderCase(pc);
  el.say.focus();
}

function const_persistAndRender(c) {
  renderCase(publicCase(c));
}

function sendSay(raw) {
  const text = (raw ?? el.say.value).trim();
  if (!text || !bridge || bridge.ended) return;
  el.say.value = '';
  el.typing.hidden = false;
  el.typingLabel.textContent = 'agent is thinking…';
  bridge.callerSays(text).then(() => {
    setTimeout(() => {
      if (!bridge?.session) return;
      if (el.typing && !el.phone.classList.contains('speaking')) el.typing.hidden = true;
    }, 200);
  });
}

async function hangUp() {
  if (!bridge || bridge.ended) return;
  speech.stop();
  await bridge.session?.close({ endedBy: 'caller_hangup' });
  bridge.ended = true;
  clearInterval(timerHandle);
  setInCallUi(false);
  setCallState('ended', 'You hung up');
  const c = activeSession?.case;
  if (c) renderCase(publicCase(c));
}

/* ───────────────────────── wiring ───────────────────────── */

el.btnCall.addEventListener('click', () => startCall({ mode: 'intake' }));
el.btnSend.addEventListener('click', () => sendSay());
el.say.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    sendSay();
  }
});
el.btnInterrupt.addEventListener('click', () => bridge?.interrupt());
el.btnHangup.addEventListener('click', () => hangUp());
el.chips.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-say]');
  if (!b) return;
  if (!bridge || bridge.ended) {
    startCall({ mode: 'intake' }).then(() => {
      setTimeout(() => sendSay(b.dataset.say), 1400);
    });
  } else {
    sendSay(b.dataset.say);
  }
});
el.btnFollowup.addEventListener('click', () => {
  const caseId = pendingFollowupCase;
  if (!caseId) return;
  startCall({ mode: 'followup', caseId });
  setTimeout(() => {
    if (!bridge || bridge.ended) return;
    bridge.callerSays('No, they never replied.');
  }, 9500);
});
el.btnLetter.addEventListener('click', () => {
  const c = activeSession?.case;
  if (!c) return;
  renderCase(publicCase(c));
  const item = (c.outbox || []).find((m) => m.kind === 'complaint');
  if (item) openOutboxItem(item, publicCase(c));
  else if (c.letter) {
    el.modalKicker.textContent = 'Written complaint';
    el.modalTitle.textContent = c.letter.subject;
    el.modalBody.textContent = c.letter.body;
    el.modal.hidden = false;
  }
});
for (const id of ['modal-close', 'modal-close-2']) $(id).addEventListener('click', () => (el.modal.hidden = true));
el.modal.addEventListener('click', (e) => {
  if (e.target === el.modal) el.modal.hidden = true;
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') el.modal.hidden = true;
});
el.wireToggle.addEventListener('click', () => {
  const open = el.wireBody.hidden;
  el.wireBody.hidden = !open;
  el.wireToggle.setAttribute('aria-expanded', String(open));
  el.wireToggle.querySelector('.chev').textContent = open ? '▾' : '▸';
});
el.btnSound.addEventListener('click', () => {
  speech.enabled = !speech.enabled;
  el.btnSound.textContent = speech.enabled ? '🔊 Voice on' : '🔇 Voice off';
  el.btnSound.setAttribute('aria-pressed', String(speech.enabled));
  if (!speech.enabled) speech.stop();
});
el.btnReset.addEventListener('click', () => {
  speech.stop();
  world.reset();
  location.reload();
});

// Optional: browser speech recognition (Chrome desktop) → "voice in".
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
if (SR) {
  const mic = document.createElement('button');
  mic.type = 'button';
  mic.className = 'send';
  mic.textContent = '🎤';
  mic.title = 'Speak your answer';
  el.inputRow.insertBefore(mic, el.say);
  let rec = null;
  mic.addEventListener('click', () => {
    if (rec) {
      rec.stop();
      rec = null;
      return;
    }
    rec = new SR();
    rec.lang = 'en-US';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      const text = e.results[0][0].transcript;
      rec = null;
      sendSay(text);
    };
    rec.onend = () => (rec = null);
    rec.onerror = () => (rec = null);
    try {
      rec.start();
    } catch {
      rec = null;
    }
  });
}

// Show the latest case on load, and live line details when the server has them.
(async function init() {
  const cases = Object.values(world.data.cases).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  if (cases[0]) {
    renderCase(publicCase(cases[0]));
    activeSession = { case: cases[0], closed: true };
  }
  if (document.querySelector('meta[name="iw-static"]')) return; // static GitHub Pages build: simulator only
  try {
    const res = await fetch('/api/config', { headers: { accept: 'application/json' } });
    if (res.ok) {
      const cfg = await res.json();
      el.pillBrain.textContent = `${cfg.brain} brain`;
      if (cfg.phoneNumber) {
        el.pillLine.textContent = cfg.phoneNumber;
        el.liveLine.hidden = false;
        el.livePhone.textContent = cfg.phoneNumber;
        el.livePhone.href = `tel:${cfg.phoneNumber}`;
        if (cfg.outboundUrl) el.liveOutbound.href = cfg.outboundUrl;
      }
    }
  } catch {
    /* static GitHub Pages deployment: simulator only */
  }
  window.__IW__ = { world, startCall, sendSay, get bridge() { return bridge; }, get session() { return activeSession; }, renderCase };
})();
