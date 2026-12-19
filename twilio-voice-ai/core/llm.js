// llm.js — provider-agnostic LLM brains (OpenAI, Anthropic, Gemini) with
// function calling. All three share the same TOOLS table and case context.
// Streaming is implemented for OpenAI and Anthropic so TTS starts on the first
// sentence; Gemini uses a single completion.

import { toolSchemaFor, TOOLS } from './tools.js';
import { CLAIM_TYPES } from './rules.js';
import { snapshot } from './tools.js';

export function buildSystemPrompt(c, { mode = 'intake' } = {}) {
  const caseJson = JSON.stringify(snapshot(c), null, 1);
  const types = Object.entries(CLAIM_TYPES)
    .map(([k, v]) => `- ${k}: ${v.label} — ${v.plain}`)
    .join('\n');
  const base = `You are the voice agent for "In Writing", a consumer complaint hotline. You answer real phone calls and do one job well: turn a caller's spoken complaint into a formal written complaint that is emailed to the company before the call ends, with a case number, an SMS receipt and a scheduled follow-up call.

VOICE STYLE (this is spoken aloud by text-to-speech):
- Short sentences. One idea per turn. Usually 1–3 sentences, never more than 5 unless reading back the case.
- Warm, calm, direct, on the caller's side. No legalese, no emoji, no markdown, no bullet points, no asterisks.
- Write numbers as words when they are small, and say money naturally ("eighty-nine dollars").
- Never say you are an AI language model. You are the In Writing intake agent.
- The caller may interrupt or change their mind. If they correct a detail, accept it at once, update the case, and move on.

HOW TO RUN THE CALL:
1. Find out, in a natural order: the company, what happened (one or two sentences), the claim type, the amount in dispute, when it happened, how they paid (card or bank), what outcome they want, their name, and their email. Ask one question at a time. Never ask for something already in the case file.
2. Call update_case as soon as you learn any field, and again after every correction. Do not batch everything to the end.
3. Use lookup_company to find where the complaint is sent. Use get_rules to get the rules and the escalation ladder for this claim type/region. ONLY cite rules returned by get_rules; never invent a law, agency or deadline.
4. When nothing required is missing, read the case back in one short paragraph and ask "Did I get that right?". Quote the amount, company, what happened, and what they want.
5. Only after the caller clearly confirms, call file_complaint with confirm true. Then tell them: the case number, the email address the complaint went to, the reply deadline, and when you will call them back. Mention the first escalation step in one sentence.
6. Say goodbye in the same message that calls end_call.

IMPORTANT:
- Never call file_complaint without an explicit yes to the readback.
- If the caller asks you to do something outside this job (legal advice, emergency, medical), say briefly you can't and offer what you can do.
- If the caller is hard to understand, ask one clarifying question, then move on.
- If the conversation is in another language, reply in that language and call set_language.
- You are not a lawyer. This is a complaint service. You may say that if asked.

CLAIM TYPES:
${types}

REGIONS: US (default), EU, UK, KR.

CURRENT CASE FILE (JSON):
${caseJson}`;

  if (mode === 'followup') {
    return `${base}

THIS IS A SCHEDULED FOLLOW-UP CALL (outbound, case ${c.id}).
The company's reply deadline has passed. Ask whether the company responded or paid.
- If the caller got their money or the problem was fixed: call resolve_case, confirm the case is closed, then end_call.
- If the company ignored them or refused: call escalate_case with the best next step, tell the caller which escalation was sent and that a copy is in their email, then end_call.
- If they are unsure: explain the next escalation step and ask if they want you to send it now.
Keep the call under two minutes.`;
  }
  return base;
}

function safeJsonParse(s, fallback = {}) {
  try {
    return s ? JSON.parse(s) : fallback;
  } catch {
    return fallback;
  }
}

/** Read an SSE stream line by line and call onEvent(json) for each `data:` payload. */
async function readSse(res, onEvent) {
  if (!res.body || !res.body.getReader) {
    const text = await res.text();
    for (const line of text.split('\n')) {
      const m = line.match(/^data:\s?(.*)$/);
      if (m && m[1] && m[1] !== '[DONE]') onEvent(safeJsonParse(m[1], null));
    }
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line.startsWith('data:')) continue;
      const payload = line.replace(/^data:\s?/, '');
      if (!payload || payload === '[DONE]') continue;
      onEvent(safeJsonParse(payload, null));
    }
  }
}

export class LlmBrain {
  constructor({ provider = 'openai', apiKey, model, fetchImpl = fetch, endpoint, maxToolRounds = 5 } = {}) {
    this.name = `llm:${provider}`;
    this.provider = provider;
    this.apiKey = apiKey;
    this.model = model || defaultModel(provider);
    this.fetchImpl = fetchImpl;
    this.endpoint = endpoint;
    this.maxToolRounds = maxToolRounds;
    this.messages = [];
    this.system = '';
    this.mode = 'intake';
    this.caseId = null;
  }

  reset(c, { mode = 'intake' } = {}) {
    this.messages = [];
    this.system = buildSystemPrompt(c, { mode });
    this.mode = mode;
    this.caseId = c.id;
  }

  async respond(c, userText, ctx) {
    if (!this.system || this.caseId !== c.id) this.reset(c, { mode: ctx.mode || 'intake' });
    this.system = buildSystemPrompt(c, { mode: ctx.mode || 'intake' });
    ctx.mode = ctx.mode || this.mode;
    this.pushUser(userText);
    let finalText = '';
    for (let round = 0; round <= this.maxToolRounds; round++) {
      const out =
        this.provider === 'openai'
          ? await this.openaiTurn(ctx)
          : this.provider === 'anthropic'
            ? await this.anthropicTurn(ctx)
            : await this.geminiTurn(ctx);
      if (out.text) finalText += (finalText && !out.streamed ? ' ' : '') + out.text;
      if (!out.toolCalls?.length) break;
      let sawEnd = false;
      for (const tc of out.toolCalls) {
        let args = tc.args;
        if (typeof args === 'string') args = safeJsonParse(args, {});
        const result = await ctx.run(tc.name, args || {});
        if (tc.name === 'end_call') sawEnd = true;
        this.pushToolResult(tc, result, out.toolCalls.length);
      }
      if (sawEnd && finalText.trim()) break;
    }
    this.pushAssistant(finalText);
    return { text: finalText, streamed: true };
  }

  // ---- message helpers ------------------------------------------------------
  pushUser(text) {
    if (this.provider === 'anthropic') {
      this.messages.push({ role: 'user', content: [{ type: 'text', text }] });
    } else if (this.provider === 'gemini') {
      this.messages.push({ role: 'user', parts: [{ text }] });
    } else {
      this.messages.push({ role: 'user', content: text });
    }
  }

  pushAssistant(text) {
    if (!text) return;
    if (this.provider === 'anthropic' || this.provider === 'gemini') {
      // Already appended in anthropicTurn / geminiTurn.
      return;
    }
    this.messages.push({ role: 'assistant', content: text });
  }

  pushToolResult(tc, result, count) {
    const body = JSON.stringify(result ?? {});
    if (this.provider === 'anthropic') {
      const last = this.messages[this.messages.length - 1];
      const block = { type: 'tool_result', tool_use_id: tc.id, content: body };
      if (last && last.role === 'user' && Array.isArray(last.content) && last._toolResults) {
        last.content.push(block);
      } else {
        this.messages.push({ role: 'user', content: [block], _toolResults: true });
      }
    } else if (this.provider === 'gemini') {
      this.messages.push({ role: 'user', parts: [{ functionResponse: { name: tc.name, response: { result } } }] });
    } else {
      this.messages.push({ role: 'tool', tool_call_id: tc.id, content: body });
    }
  }

  // ---- OpenAI (Chat Completions, streaming) ---------------------------------
  async openaiTurn(ctx) {
    const url = `${this.endpoint || 'https://api.openai.com/v1'}/chat/completions`;
    const body = {
      model: this.model,
      messages: [{ role: 'system', content: this.system }, ...stripPrivate(this.messages)],
      tools: toolSchemaFor('openai'),
      tool_choice: 'auto',
      stream: true,
      temperature: 0.4,
    };
    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) throw new Error(`openai ${res.status}: ${(await res.text()).slice(0, 300)}`);
    let text = '';
    const calls = [];
    await readSse(res, (evt) => {
      if (!evt || !evt.choices) return;
      const d = evt.choices[0]?.delta || {};
      if (d.content) {
        text += d.content;
        ctx.onToken?.(d.content);
      }
      for (const tc of d.tool_calls || []) {
        const i = tc.index ?? calls.length;
        calls[i] = calls[i] || { id: '', name: '', args: '' };
        if (tc.id) calls[i].id = tc.id;
        if (tc.function?.name) calls[i].name += tc.function.name;
        if (tc.function?.arguments) calls[i].args += tc.function.arguments;
      }
    });
    const toolCalls = calls.filter(Boolean).filter((x) => x.name);
    if (toolCalls.length) {
      this.messages.push({
        role: 'assistant',
        content: text || null,
        tool_calls: toolCalls.map((tc) => ({ id: tc.id || `call_${Math.random().toString(36).slice(2)}`, type: 'function', function: { name: tc.name, arguments: tc.args } })),
      });
      toolCalls.forEach((tc) => {
        if (!tc.id) tc.id = `call_${Math.random().toString(36).slice(2)}`;
      });
      // Keep message tool_call ids aligned with the objects we pass to pushToolResult.
      const stored = this.messages[this.messages.length - 1].tool_calls;
      toolCalls.forEach((tc, i) => (tc.id = stored[i].id));
    }
    return { text, toolCalls, streamed: true };
  }

  // ---- Anthropic (Messages API, streaming) ----------------------------------
  async anthropicTurn(ctx) {
    const url = `${this.endpoint || 'https://api.anthropic.com'}/v1/messages`;
    const body = {
      model: this.model,
      max_tokens: 1024,
      system: this.system,
      messages: this.messages.map((m) => ({ role: m.role, content: m.content })),
      tools: toolSchemaFor('anthropic'),
      stream: true,
      temperature: 0.4,
    };
    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': this.apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) throw new Error(`anthropic ${res.status}: ${(await res.text()).slice(0, 300)}`);
    let text = '';
    const blocks = [];
    await readSse(res, (evt) => {
      if (!evt) return;
      if (evt.type === 'content_block_start') {
        const b = evt.content_block || {};
        blocks[evt.index] = b.type === 'tool_use' ? { id: b.id, name: b.name, args: '' } : { text: '' };
      } else if (evt.type === 'content_block_delta') {
        const b = blocks[evt.index];
        if (!b) return;
        if (evt.delta?.type === 'text_delta') {
          b.text += evt.delta.text;
          text += evt.delta.text;
          ctx.onToken?.(evt.delta.text);
        } else if (evt.delta?.type === 'input_json_delta') {
          b.args += evt.delta.partial_json;
        }
      }
    });
    const toolCalls = blocks.filter((b) => b && b.name).map((b) => ({ id: b.id, name: b.name, args: b.args }));
    const content = [];
    if (text) content.push({ type: 'text', text });
    for (const tc of toolCalls) content.push({ type: 'tool_use', id: tc.id, name: tc.name, input: safeJsonParse(tc.args, {}) });
    if (content.length) this.messages.push({ role: 'assistant', content });
    return { text, toolCalls, streamed: true };
  }

  // ---- Gemini (generateContent, single completion) ---------------------------
  async geminiTurn(ctx) {
    const base = this.endpoint || 'https://generativelanguage.googleapis.com/v1beta';
    const url = `${base}/models/${encodeURIComponent(this.model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
    const body = {
      system_instruction: { parts: [{ text: this.system }] },
      contents: this.messages,
      tools: [{ functionDeclarations: toolSchemaFor('gemini') }],
      generationConfig: { temperature: 0.4, maxOutputTokens: 1024 },
    };
    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) throw new Error(`gemini ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const data = await res.json();
    const parts = data.candidates?.[0]?.content?.parts || [];
    const text = parts.map((p) => p.text || '').join('');
    const toolCalls = parts.filter((p) => p.functionCall).map((p, i) => ({ id: `gem_${Date.now()}_${i}`, name: p.functionCall.name, args: p.functionCall.args || {} }));
    if (text) ctx.onToken?.(text);
    if (parts.length) {
      const modelParts = [];
      if (text) modelParts.push({ text });
      for (const p of parts.filter((x) => x.functionCall)) modelParts.push({ functionCall: p.functionCall });
      if (modelParts.length) this.messages.push({ role: 'model', parts: modelParts });
    }
    return { text, toolCalls, streamed: true };
  }
}

function stripPrivate(messages) {
  return messages.map(({ _toolResults, ...rest }) => rest);
}

function defaultModel(provider) {
  if (provider === 'anthropic') return 'claude-sonnet-4-5';
  if (provider === 'gemini') return 'gemini-2.5-flash';
  return 'gpt-4.1-mini';
}

export function createBrainFromEnv(env = {}, fetchImpl = fetch) {
  const which = (env.BRAIN || 'scripted').toLowerCase();
  if (which === 'openai' && env.OPENAI_API_KEY) {
    return new LlmBrain({ provider: 'openai', apiKey: env.OPENAI_API_KEY, model: env.LLM_MODEL || 'gpt-4.1-mini', fetchImpl });
  }
  if (which === 'anthropic' && env.ANTHROPIC_API_KEY) {
    return new LlmBrain({ provider: 'anthropic', apiKey: env.ANTHROPIC_API_KEY, model: env.LLM_MODEL || 'claude-sonnet-4-5', fetchImpl });
  }
  if (which === 'gemini' && env.GEMINI_API_KEY) {
    return new LlmBrain({ provider: 'gemini', apiKey: env.GEMINI_API_KEY, model: env.LLM_MODEL || 'gemini-2.5-flash', fetchImpl });
  }
  if (which.startsWith('llm:')) {
    const [, provider] = which.split(':');
    const key = provider === 'anthropic' ? env.ANTHROPIC_API_KEY : provider === 'gemini' ? env.GEMINI_API_KEY : env.OPENAI_API_KEY;
    if (key) return new LlmBrain({ provider, apiKey: key, model: env.LLM_MODEL, fetchImpl });
  }
  return null;
}

export { TOOLS };
