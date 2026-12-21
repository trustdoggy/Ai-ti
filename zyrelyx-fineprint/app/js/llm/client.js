// Fineprint llm/client.js — optional BYOK OpenAI-compatible client (browser fetch or Node fetch).
// Keys live only in sessionStorage (UI) / env (proxy) and are never bundled or persisted by Fineprint.

export class LLMError extends Error {
  constructor(message, { retryable = false, status = 0, code = 'llm_error' } = {}) {
    super(message);
    this.name = 'LLMError';
    this.retryable = retryable;
    this.status = status;
    this.code = code;
  }
}

export class CircuitBreaker {
  constructor({ failureThreshold = 3, cooldownMs = 5 * 60 * 1000, now = () => Date.now() } = {}) {
    this.failureThreshold = failureThreshold;
    this.cooldownMs = cooldownMs;
    this.now = now;
    this.consecutiveFailures = 0;
    this.openedAt = null;
    this.halfOpenTrial = false;
  }

  get state() {
    if (this.openedAt == null) return this.consecutiveFailures > 0 ? 'closed' : 'closed';
    if (this.now() - this.openedAt >= this.cooldownMs) return 'half_open';
    return 'open';
  }

  allow() {
    const s = this.state;
    if (s === 'open') return false;
    if (s === 'half_open') {
      if (this.halfOpenTrial) return false;
      this.halfOpenTrial = true;
      return true;
    }
    return true;
  }

  onSuccess() {
    this.consecutiveFailures = 0;
    this.openedAt = null;
    this.halfOpenTrial = false;
  }

  onFailure() {
    this.consecutiveFailures++;
    if (this.state === 'half_open' || this.consecutiveFailures >= this.failureThreshold) {
      this.openedAt = this.now();
      this.halfOpenTrial = false;
    }
  }
}

export function isRetryableStatus(status) {
  return status === 429 || status === 408 || status >= 500;
}

export function createLLMClient({ baseUrl, apiKey, model, fetchImpl = globalThis.fetch, timeoutMs = 20000, breaker = new CircuitBreaker(), now = () => Date.now() } = {}) {
  const enabled = Boolean(baseUrl && model);
  async function complete({ system, user, maxTokens = 1400 }) {
    if (!enabled) throw new LLMError('LLM is not configured', { retryable: false, code: 'not_configured' });
    if (!breaker.allow()) throw new LLMError('Circuit breaker is open', { retryable: false, code: 'circuit_open' });
    const url = `${String(baseUrl).replace(/\/+$/, '')}/chat/completions`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const t0 = now();
    try {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({
          model,
          temperature: 0,
          max_tokens: maxTokens,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        const retryable = isRetryableStatus(res.status);
        if (retryable) breaker.onFailure();
        throw new LLMError(`LLM HTTP ${res.status}`, { retryable, status: res.status, code: retryable ? 'http_retryable' : 'http_client_error' });
      }
      const data = await res.json();
      const text = data?.choices?.[0]?.message?.content ?? '';
      if (!text || !text.trim()) throw new LLMError('empty response', { retryable: true, code: 'empty_response' });
      breaker.onSuccess();
      return {
        text,
        usage: data.usage || { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
        latencyMs: now() - t0,
      };
    } catch (err) {
      if (err instanceof LLMError) throw err;
      const aborted = controller.signal.aborted;
      breaker.onFailure();
      throw new LLMError(aborted ? 'LLM request timed out' : `LLM network error: ${err?.message || err}`, { retryable: true, code: aborted ? 'timeout' : 'network_error' });
    } finally {
      clearTimeout(timer);
    }
  }
  return { enabled, breaker, complete };
}
