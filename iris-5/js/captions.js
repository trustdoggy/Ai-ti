// Caption helpers: timestamps, SRT / WebVTT files and segment estimation.
// Pure functions (no DOM) so they run in Node tests and in the browser.

/** Seconds → "m:ss" (floor) or "h:mm:ss" for an hour or more. */
export function formatClock(seconds) {
  const total = Math.max(0, Number(seconds) || 0);
  const whole = Math.floor(total);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  const ss = String(s).padStart(2, '0');
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${ss}`;
  return `${m}:${ss}`;
}

/** Seconds → "m:ss.d" (used for durations on cards, e.g. "0:11.4"). */
export function formatDuration(seconds, tenths = true) {
  const total = Math.max(0, Number(seconds) || 0);
  const whole = Math.floor(total);
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  const base = `${m}:${String(s).padStart(2, '0')}`;
  if (!tenths) return base;
  const t = Math.floor((total - whole) * 10);
  return `${base}.${t}`;
}

function pad(n, width = 2) {
  return String(n).padStart(width, '0');
}

/** Seconds → SRT timestamp "HH:MM:SS,mmm". */
export function srtTime(seconds) {
  const ms = Math.max(0, Math.round((Number(seconds) || 0) * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const milli = ms % 1000;
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(milli, 3)}`;
}

/** Seconds → WebVTT timestamp "HH:MM:SS.mmm". */
export function vttTime(seconds) {
  return srtTime(seconds).replace(',', '.');
}

/** Sanitise a segment list from the API: numeric start/end, non-empty text, sorted. */
export function normalizeSegments(segments) {
  if (!Array.isArray(segments)) return [];
  return segments
    .map((seg, i) => ({
      id: String(seg?.id ?? `seg_${i + 1}`),
      start: Math.max(0, Number(seg?.start) || 0),
      end: Math.max(0, Number(seg?.end) || 0),
      text: String(seg?.text ?? '').trim(),
    }))
    .filter((seg) => seg.text.length > 0)
    .sort((a, b) => a.start - b.start)
    .map((seg) => (seg.end < seg.start ? { ...seg, end: seg.start } : seg));
}

/** Join segment texts into one transcript paragraph. */
export function segmentsToText(segments) {
  return normalizeSegments(segments)
    .map((s) => s.text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Build a SubRip (.srt) file from timed segments. */
export function toSrt(segments) {
  const segs = normalizeSegments(segments);
  return (
    segs
      .map((seg, i) => `${i + 1}\n${srtTime(seg.start)} --> ${srtTime(seg.end)}\n${seg.text}\n`)
      .join('\n') || ''
  );
}

/** Build a WebVTT (.vtt) file from timed segments (usable as a <track>). */
export function toVtt(segments) {
  const segs = normalizeSegments(segments);
  const body = segs
    .map((seg, i) => `${i + 1}\n${vttTime(seg.start)} --> ${vttTime(seg.end)}\n${seg.text}\n`)
    .join('\n');
  return `WEBVTT\n\n${body}`;
}

/**
 * Estimate timed segments for text that did not come with timings
 * (e.g. a typed reply in demo mode). Splits on sentence boundaries and
 * budgets about 0.42 s per word, never less than 1.4 s per segment.
 */
export function estimateSegments(text, { secondsPerWord = 0.42, minSeconds = 1.4 } = {}) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const parts = clean.match(/[^.!?…]+[.!?…]*/g)?.map((p) => p.trim()).filter(Boolean) ?? [clean];
  let t = 0;
  const out = [];
  parts.forEach((part, i) => {
    const words = part.split(' ').filter(Boolean).length || 1;
    const dur = Math.max(minSeconds, words * secondsPerWord);
    const start = Math.round(t * 1000) / 1000;
    const end = Math.round((t + dur) * 1000) / 1000;
    out.push({ id: `seg_est_${i + 1}`, start, end, text: part });
    t = end;
  });
  return out;
}

/** Total length of a segment list in seconds. */
export function segmentsDuration(segments) {
  const segs = normalizeSegments(segments);
  return segs.reduce((max, s) => Math.max(max, s.end), 0);
}

/** Word count of a transcript (used for confidence captions / stats). */
export function wordCount(text) {
  const m = String(text || '').trim().match(/\S+/g);
  return m ? m.length : 0;
}

/** Simple relative-day label for a note timestamp: "Today 9:41 AM" / "Yesterday 6:12 PM" / "Dec 18, 6:12 PM". */
export function formatNoteTime(ms, now = Date.now(), timeZone) {
  const d = new Date(ms);
  const n = new Date(now);
  const optsTime = { hour: 'numeric', minute: '2-digit', timeZone };
  const fmtTime = new Intl.DateTimeFormat('en-US', optsTime);
  const tidy = (s) => s.replace(/[\u202f\u00a0]/g, ' ');
  const dayKey = (x) => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(x);
  const key = dayKey(d);
  if (key === dayKey(n)) return `Today ${tidy(fmtTime.format(d))}`;
  const y = new Date(now - 24 * 3600 * 1000);
  if (key === dayKey(y)) return `Yesterday ${tidy(fmtTime.format(d))}`;
  const fmtDay = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone });
  return `${fmtDay.format(d)}, ${tidy(fmtTime.format(d))}`;
}
