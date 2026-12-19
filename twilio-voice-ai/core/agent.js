// agent.js — AgentSession: the transport-independent conversation engine.
// It speaks the Twilio Conversation Relay WebSocket protocol (through an
// injected `sink`) and is reused by:
//   - src/server/relay-ws.js  (real Twilio calls)
//   - src/client/app.js       (browser simulator, which plays Twilio's side)
//   - test/relay-ws.test.js   (protocol tests)

import {
  IN,
  OUT,
  parseIncoming,
  buildTextMessage,
  buildTextMessages,
  buildEndMessage,
  ttsNormalize,
  describeMessage,
} from './protocol.js';
import { executeTool } from './tools.js';
import { newCase, publicCase } from './cases.js';
import { ScriptedBrain, followupOpening } from './brain.js';
import { LlmBrain } from './llm.js';

export const DEFAULT_GREETING = 'In Writing. Tell me what happened, and I will put it in writing before you hang up.';

export class AgentSession {
  /**
   * @param {object} opts
   * @param {object} opts.world  storage + delivery adapters
   * @param {object} opts.brain  brain instance (ScriptedBrain or LlmBrain)
   * @param {Function} opts.sink sends a JSON-serializable message to Twilio (or the simulator)
   * @param {Function} [opts.onEvent] UI/log callback
   * @param {object} [opts.timing] { endDelayMs, silenceRepromptMs, maxSilenceReprompts }
   */
  constructor({ world, brain, sink, onEvent, timing = {}, greeting = DEFAULT_GREETING }) {
    this.world = world;
    this.brain = brain || new ScriptedBrain();
    this.sink = sink || (() => {});
    this.onEvent = onEvent || (() => {});
    this.timing = {
      endDelayMs: timing.endDelayMs ?? estimateEndDelayMs,
      silenceRepromptMs: timing.silenceRepromptMs ?? 14000,
      maxSilenceReprompts: timing.maxSilenceReprompts ?? 2,
    };
    this.greeting = greeting;
    this.case = null;
    this.mode = 'intake';
    this.sessionId = null;
    this.callSid = null;
    this.closed = false;
    this.phase = 'idle';
    this._pendingEnd = null;
    this._endTimer = null;
    this._silenceTimer = null;
    this._silenceCount = 0;
    this._busy = false;
    this._streamedText = '';
    this._tokenSpeechMs = 0;
    this.transcript = [];
  }

  /** Handle a Twilio `setup` message: bind the call to a case. */
  async handleSetup(msg = {}) {
    this.sessionId = msg.sessionId || this.sessionId;
    this.callSid = msg.callSid || this.callSid;
    const params = msg.customParameters || {};
    const fromPhone = normalizePhone(msg.from || params.phone || '');
    this.mode = params.mode === 'followup' ? 'followup' : 'intake';

    let c = null;
    if (params.caseId) c = await this.world.getCase(params.caseId);
    if (!c && this.mode === 'intake' && fromPhone) {
      const open = await this.world.findOpenCaseByPhone(fromPhone);
      if (open && open.status !== 'intake') c = open;
    }
    if (c) {
      this.case = c;
      this.returning = true;
    } else {
      const id = await this.world.nextCaseId();
      c = newCase({ id, phone: fromPhone, sessionId: this.sessionId, region: params.region || 'US', now: this.world.now() });
      await this.world.saveCase(c);
      this.case = c;
      this.returning = false;
    }
    if (this.mode === 'followup' && c.status === 'sent') {
      c.status = 'followup_due';
      c.followUpCalledAt = new Date(this.world.now()).toISOString();
      await this.world.saveCase(c);
    }

    // Opening line: spoken by Twilio's welcomeGreeting on a real call, by the
    // simulator in the browser. We record it so the brain knows it was said.
    let opening;
    if (this.mode === 'followup') {
      opening = this.greeting && this.greeting !== DEFAULT_GREETING ? this.greeting : followupOpening(c);
    } else if (this.returning && this.greeting && this.greeting !== DEFAULT_GREETING) {
      opening = this.greeting;
    } else if (this.returning) {
      opening = returningGreeting(c);
    } else {
      opening = this.greeting;
    }
    this.opening = opening;
    this.phase = 'awaiting_caller';
    this._record('agent', opening);
    this._event({ channel: 'transcript', role: 'agent', text: opening, at: nowIso() });

    if (this.mode === 'followup' || this.returning) {
      // The greeting already asked a question; wait for the caller.
      this._armSilence();
    }
    return this.case;
  }

  /** Incoming WebSocket frames from Twilio (raw string / Buffer / object). */
  async handleMessage(raw) {
    const msg = parseIncoming(raw);
    if (msg.type === 'invalid') return;
    this.onEvent({ channel: 'relay', dir: 'in', type: msg.type, text: describeMessage('in', msg).text, raw: msg, at: nowIso() });
    switch (msg.type) {
      case IN.SETUP:
        if (!this.case) await this.handleSetup(msg);
        return;
      case IN.PROMPT:
        await this.handlePrompt(msg);
        return;
      case IN.INTERRUPT:
        this.handleInterrupt(msg);
        return;
      case IN.DTMF:
        await this.handleDtmf(msg);
        return;
      case IN.ERROR:
        this._event({ channel: 'error', text: msg.description || 'Twilio error', at: nowIso() });
        return;
      default:
        return;
    }
  }

  async handlePrompt(msg) {
    this._clearSilence();
    const text = String(msg.voicePrompt || '').trim();
    if (msg.last === false) {
      // Interim transcript (partialPrompts). We only act on the final turn.
      if (text) this._event({ channel: 'interim', role: 'caller', text, at: nowIso() });
      return;
    }
    if (!text) return;
    this._record('caller', text);
    this._event({ channel: 'transcript', role: 'caller', text, at: nowIso() });
    await this._maybeStartNewCase(text);
    if (this._busy) {
      // Caller spoke while we were still generating: queue is not needed for
      // the scripted brain; for LLM the new prompt supersedes. Just proceed.
    }
    this._busy = true;
    try {
      await this._think(text, msg);
    } catch (err) {
      this._event({ channel: 'error', text: `brain error: ${err.message}`, at: nowIso() });
      if (this.brain instanceof LlmBrain) {
        // The model or network is unavailable mid-call: finish the call with
        // the deterministic brain so the caller is never left in silence.
        this._event({ channel: 'system', text: 'switching to the scripted fallback brain', at: nowIso() });
        this.brain = new ScriptedBrain();
        try {
          await this._think(text, msg);
        } catch (err2) {
          this._event({ channel: 'error', text: `fallback error: ${err2.message}`, at: nowIso() });
          await this._say('Sorry, I had trouble there for a second. Could you say that again?');
        }
      } else {
        await this._say('Sorry, I had trouble there for a second. Could you say that again?');
      }
    } finally {
      this._busy = false;
    }
    if (!this.closed) this._armSilence();
  }

  /** Returning caller who says "something new" gets a fresh case file. */
  async _maybeStartNewCase(text) {
    if (!this.returning || !this.case || this.case.status === 'intake') return;
    const aboutOld = /about (?:that|the|my) (?:case|complaint)|that case|the case|status|update|escalat|refund(?:ed)?|paid|resolved|they (?:did|haven|replied|paid)/i.test(text);
    const wantsNew = /\b(new|another|different|something else|new problem|not about)\b/i.test(text);
    if (wantsNew && !aboutOld) {
      const id = await this.world.nextCaseId();
      const c = newCase({ id, phone: normalizePhone(this.case.phone), sessionId: this.sessionId, region: 'US', now: this.world.now() });
      await this.world.saveCase(c);
      this.case = c;
      this.returning = false;
      this.mode = 'intake';
      if (this.brain instanceof LlmBrain) this.brain.reset(c, { mode: 'intake' });
      this._event({ channel: 'system', text: `new case ${id} opened on the same call`, at: nowIso() });
    }
  }

  async _think(text, msg = {}) {
    const c = this.case;
    c.turns = (c.turns || 0) + 1;
    this._streamedText = '';
    const run = async (name, args) => {
      const res = await executeTool(name, args, {
        c,
        world: this.world,
        emit: (m) => this._send(m),
        endAfterSpeech: (reason) => {
          this._pendingEnd = reason;
        },
      });
      this._event({ channel: 'tool', name, args, result: res, at: nowIso() });
      return res;
    };
    const ctx = {
      run,
      mode: this.mode,
      onToken: (delta) => {
        if (!delta) return;
        this._streamedText += delta;
        this._tokenSpeechMs += estimateSpeechMs(delta);
        this._send({ type: OUT.TEXT, token: delta, last: false, interruptible: true, preemptible: false });
      },
      endAfterSpeech: (reason) => {
        this._pendingEnd = reason;
      },
    };

    let result;
    if (this.brain instanceof LlmBrain) {
      if (!this.brain.system || this.brain.caseId !== c.id || this.brain.mode !== this.mode) {
        this.brain.reset(c, { mode: this.mode });
      }
      result = await this.brain.respond(c, text, ctx);
      if (result.streamed) {
        const finalText = (this._streamedText || result.text || '').trim();
        if (this._streamedText) {
          this._send({ type: OUT.TEXT, token: ' ', last: true, interruptible: true, preemptible: false });
        } else if (finalText) {
          await this._say(finalText);
        }
        this._finishSpeech(finalText);
      } else {
        await this._say(result.text || '');
      }
    } else {
      const reply = await this.brain.respond(c, text, ctx);
      await this._say(reply || '');
    }
    await this.world.saveCase(c);

    // The scripted brain signals the end through the end_call tool; the LLM
    // brains call end_call in the same response as their goodbye.
    if (this._pendingEnd) {
      this._scheduleEnd(this._pendingEnd);
    }
  }

  /** Send a full reply as conversation-relay text tokens. */
  async _say(text) {
    const spoken = ttsNormalize(text);
    if (!spoken) return;
    const msgs = buildTextMessages(spoken);
    for (const m of msgs) {
      this._send(m);
      await sleep(Math.min(60, msgs.length > 1 ? 30 : 0));
    }
    this._finishSpeech(spoken);
  }

  _finishSpeech(text) {
    if (text) {
      this._record('agent', text);
      this._event({ channel: 'transcript', role: 'agent', text, at: nowIso() });
    }
    this.phase = this._pendingEnd ? 'closing' : 'awaiting_caller';
    if (!this._pendingEnd) this._armSilence();
  }

  _scheduleEnd(reason) {
    if (this._endTimer) return;
    const ms = typeof this.timing.endDelayMs === 'function' ? this.timing.endDelayMs(this._streamedText) : this.timing.endDelayMs;
    this._event({ channel: 'system', text: `call will end in ${Math.round(ms / 100) / 10}s (${reason})`, at: nowIso() });
    this._endTimer = setTimeout(() => {
      this._endTimer = null;
      if (this.closed) return;
      this._send(buildEndMessage({ reasonCode: reason, caseId: this.case?.id }));
      this.phase = 'ended';
    }, Math.max(0, ms));
    if (ms <= 0) {
      clearTimeout(this._endTimer);
      this._endTimer = null;
      this._send(buildEndMessage({ reasonCode: reason, caseId: this.case?.id }));
      this.phase = 'ended';
    }
  }

  handleInterrupt(msg) {
    this._event({ channel: 'system', text: `caller interrupted after "${msg.utteranceUntilInterrupt || ''}"`, at: nowIso() });
    // Twilio stops playback itself. Nothing to send; the caller's words arrive as a prompt.
  }

  async handleDtmf(msg) {
    const digit = String(msg.digit || '');
    if (this.case?._phase === 'readback' && (digit === '1' || digit === '2')) {
      await this.handlePrompt({ type: IN.PROMPT, voicePrompt: digit === '1' ? 'yes' : 'no', last: true });
    } else if (digit === '0') {
      await this._say('To reach a person, hang up and call back during business hours. Otherwise, go ahead.');
    }
  }

  _armSilence() {
    this._clearSilence();
    const ms = this.timing.silenceRepromptMs;
    if (!ms || ms <= 0 || this.closed || this.phase === 'ended') return;
    this._silenceTimer = setTimeout(async () => {
      this._silenceTimer = null;
      if (this.closed || this.phase === 'ended' || this._busy) return;
      if (this._silenceCount >= this.timing.maxSilenceReprompts) {
        this._event({ channel: 'system', text: 'caller silent — ending call', at: nowIso() });
        this._send(buildEndMessage({ reasonCode: 'no-response', caseId: this.case?.id }));
        this.phase = 'ended';
        return;
      }
      this._silenceCount += 1;
      await this._say(this.mode === 'followup' ? 'Are you still there? I can escalate the case for you, or close it if they paid.' : 'Are you still there? Go ahead whenever you are ready.');
      this._armSilence();
    }, ms);
  }

  _clearSilence() {
    if (this._silenceTimer) {
      clearTimeout(this._silenceTimer);
      this._silenceTimer = null;
    }
  }

  _send(msg) {
    if (this.closed) return;
    this.onEvent({ channel: 'relay', dir: 'out', type: msg.type, text: describeMessage('out', msg).text, raw: msg, at: nowIso() });
    try {
      this.sink(msg);
    } catch (err) {
      this._event({ channel: 'error', text: `sink error: ${err.message}`, at: nowIso() });
    }
  }

  _record(role, text) {
    this.transcript.push({ role, text, at: nowIso() });
  }

  _event(ev) {
    try {
      this.onEvent({ ...ev, at: ev.at || nowIso(), case: this.case ? publicCase(this.case) : null });
    } catch {
      /* UI callback errors must never break a call */
    }
  }

  /** Call ended (WebSocket closed / caller hung up). */
  async close({ endedBy = 'caller' } = {}) {
    if (this.closed) return;
    this.closed = true;
    this._clearSilence();
    if (this._endTimer) {
      clearTimeout(this._endTimer);
      this._endTimer = null;
    }
    if (this.case) {
      this.case.lastTranscript = this.transcript;
      this.case.endedAt = nowIso();
      this.case.endedBy = endedBy;
      try {
        await this.world.saveCase(this.case);
      } catch {
        /* ignore */
      }
    }
    this.phase = 'closed';
    this._event({ channel: 'system', text: `call closed (${endedBy})`, at: nowIso() });
  }
}

export function returningGreeting(c) {
  const deadline = c.responseDeadline ? new Date(c.responseDeadline).toLocaleDateString('en-US', { month: 'long', day: 'numeric' }) : '';
  return ttsNormalize(
    `Welcome back to In Writing. Case ${c.id} against ${c.companyName} is open, with a reply deadline of ${deadline}. Are you calling about that case, or is this something new?`,
  );
}

export function estimateSpeechMs(text) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean).length;
  return words * 380 + 500;
}

export function estimateEndDelayMs(text) {
  const ms = estimateSpeechMs(text);
  return Math.min(60000, Math.max(1500, ms + 900));
}

export function normalizePhone(p) {
  const digits = String(p || '').replace(/[^\d+]/g, '');
  return digits || '';
}

function nowIso() {
  return new Date().toISOString();
}

function sleep(ms) {
  return ms <= 0 ? Promise.resolve() : new Promise((r) => setTimeout(r, ms));
}
