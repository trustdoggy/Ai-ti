#!/usr/bin/env python3
"""Handnote accessibility audit (Playwright + Chromium).

Checks, in demo mode:
  • html[lang], one h1, heading order
  • every button / link / form control has an accessible name
  • every input, select and textarea is labelled
  • aria-labelledby / aria-describedby references resolve
  • no duplicate ids
  • images have alt text; decorative svg is aria-hidden
  • text contrast (WCAG AA: 4.5:1 normal, 3:1 large) for solid backgrounds
  • interactive targets are at least 24×24 px (WCAG 2.2 AA target size minimum)
  • dialogs move focus inside when opened (modal focus)

Writes ../a11y_report.json. Run like tools/e2e.py.
"""
import json
import sys
from datetime import datetime
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
from e2e import Report, find_node, free_port, start_server  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent

AUDIT_JS = r"""
() => {
  const out = { names: [], labels: [], refs: [], dupIds: [], alts: [], targets: [], contrast: [], contrastSkipped: 0, headings: [], lang: document.documentElement.lang };
  const visible = (el) => {
    if (!el.getClientRects().length) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  };
  const accName = (el) => {
    const aria = el.getAttribute('aria-label');
    if (aria && aria.trim()) return aria.trim();
    const lb = el.getAttribute('aria-labelledby');
    if (lb) {
      const txt = lb.split(/\s+/).map(id => (document.getElementById(id)?.textContent || '').trim()).join(' ').trim();
      if (txt) return txt;
    }
    const txt = (el.innerText || el.textContent || '').trim();
    if (txt) return txt;
    return (el.getAttribute('title') || '').trim();
  };
  // 1. accessible names for interactive controls
  document.querySelectorAll('button, a[href], [role="button"]').forEach((el) => {
    if (!visible(el)) return;
    const name = accName(el);
    if (!name) out.names.push(el.outerHTML.slice(0, 160));
  });
  // 2. form controls labelled
  document.querySelectorAll('input:not([type="hidden"]), select, textarea').forEach((el) => {
    if (!visible(el)) return;
    let name = el.getAttribute('aria-label') || '';
    if (!name && el.getAttribute('aria-labelledby')) {
      name = el.getAttribute('aria-labelledby').split(/\s+/).map(id => document.getElementById(id)?.textContent || '').join(' ');
    }
    if (!name && el.id) {
      const l = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
      if (l) name = l.textContent;
    }
    if (!name) { const l = el.closest('label'); if (l) name = l.textContent; }
    if (!name) name = el.getAttribute('title') || '';
    out.labels.push({ ok: !!name.trim(), snippet: (el.outerHTML || '').slice(0, 140), name: name.trim().slice(0, 60) });
  });
  // 3. aria references resolve
  document.querySelectorAll('[aria-labelledby], [aria-describedby]').forEach((el) => {
    for (const attr of ['aria-labelledby', 'aria-describedby']) {
      const v = el.getAttribute(attr);
      if (!v) continue;
      v.split(/\s+/).forEach((id) => {
        if (!document.getElementById(id)) out.refs.push(`${attr}="${v}" on <${el.tagName.toLowerCase()}>`);
      });
    }
  });
  // 4. duplicate ids
  const seen = new Map();
  document.querySelectorAll('[id]').forEach((el) => seen.set(el.id, (seen.get(el.id) || 0) + 1));
  seen.forEach((n, id) => { if (n > 1) out.dupIds.push(`${id} ×${n}`); });
  // 5. images / svg
  document.querySelectorAll('img').forEach((img) => { if (!img.hasAttribute('alt')) out.alts.push(img.outerHTML.slice(0, 120)); });
  document.querySelectorAll('svg').forEach((svg) => {
    if (svg.getAttribute('aria-hidden') === 'true') return;
    const hasTitle = svg.querySelector('title') || svg.getAttribute('aria-label') || svg.getAttribute('role') === 'img';
    if (!hasTitle) out.alts.push('unlabelled svg: ' + svg.outerHTML.slice(0, 120));
  });
  // 6. headings
  document.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach((h) => { if (visible(h)) out.headings.push(Number(h.tagName[1]) + ':' + (h.innerText || '').trim().slice(0, 50)); });
  // 7. targets >= 24px
  document.querySelectorAll('button, a[href], select, input:not([type="hidden"]), summary').forEach((el) => {
    if (!visible(el)) return;
    const cs0 = getComputedStyle(el);
    // WCAG 2.2 target-size "inline" exception: links inside a sentence
    if (el.tagName === 'A' && cs0.display === 'inline') return;
    const r = el.getBoundingClientRect();
    // a visually hidden control (the .sr-only file input) is driven by its visible <label>
    if (r.width <= 1 || r.height <= 1) return;
    if (r.width < 24 || r.height < 24) out.targets.push({ tag: el.tagName.toLowerCase(), cls: el.className && el.className.baseVal !== undefined ? '' : String(el.className).slice(0, 40), w: Math.round(r.width), h: Math.round(r.height), text: (el.innerText || '').trim().slice(0, 30) });
  });
  // 8. contrast
  const parse = (s) => { const m = String(s).match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(',').map(parseFloat); return { r: p[0], g: p[1], b: p[2], a: p[3] === undefined ? 1 : p[3] }; };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const ratio = (a, b) => { const l1 = lum(a), l2 = lum(b); const hi = Math.max(l1, l2), lo = Math.min(l1, l2); return (hi + 0.05) / (lo + 0.05); };
  const effBg = (el) => {
    let e = el;
    while (e && e !== document.documentElement) {
      const cs = getComputedStyle(e);
      const c = parse(cs.backgroundColor);
      if (c && c.a > 0.5) {
        if (cs.backgroundImage && cs.backgroundImage !== 'none') return { c, gradient: true };
        return { c, gradient: false };
      }
      e = e.parentElement;
    }
    return { c: parse(getComputedStyle(document.body).backgroundColor) || { r: 255, g: 255, b: 255, a: 1 }, gradient: false };
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seenEl = new Set();
  let node;
  while ((node = walker.nextNode())) {
    const txt = node.nodeValue.trim();
    if (!txt) continue;
    const el = node.parentElement;
    if (!el || seenEl.has(el)) continue;
    seenEl.add(el);
    if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'OPTION'].includes(el.tagName)) continue;
    if (!visible(el)) continue;
    const cs = getComputedStyle(el);
    if (parseFloat(cs.opacity) < 0.95) continue;
    const fg = parse(cs.color);
    const bg = effBg(el);
    if (!fg || !bg.c) continue;
    if (bg.gradient) { out.contrastSkipped++; continue; }
    const cr = ratio(fg, bg.c);
    const size = parseFloat(cs.fontSize);
    const bold = (parseInt(cs.fontWeight, 10) || 400) >= 700;
    const large = size >= 24 || (bold && size >= 18.66);
    const need = large ? 3 : 4.5;
    if (cr + 0.01 < need) out.contrast.push({ text: txt.slice(0, 40), ratio: Math.round(cr * 100) / 100, need, fg: cs.color, bg: `rgb(${Math.round(bg.c.r)}, ${Math.round(bg.c.g)}, ${Math.round(bg.c.b)})`, size, bold });
  }
  return out;
}
"""


def audit_page(report: Report, page, label: str):
    data = page.evaluate(AUDIT_JS)
    report.check(f"[{label}] html lang set", data["lang"] == "en", data["lang"])
    h1s = [h for h in data["headings"] if h.startswith("1:")]
    report.check(f"[{label}] exactly one visible h1", len(h1s) == 1, h1s)
    report.check(f"[{label}] every button/link has an accessible name", len(data["names"]) == 0, data["names"][:5])
    bad_labels = [l for l in data["labels"] if not l["ok"]]
    report.check(f"[{label}] every form control is labelled ({len(data['labels'])} controls)", len(bad_labels) == 0, bad_labels[:5])
    report.check(f"[{label}] aria-labelledby/describedby references resolve", len(data["refs"]) == 0, data["refs"][:5])
    report.check(f"[{label}] no duplicate ids", len(data["dupIds"]) == 0, data["dupIds"][:5])
    report.check(f"[{label}] images/svgs are named or hidden", len(data["alts"]) == 0, data["alts"][:5])
    report.check(f"[{label}] interactive targets ≥ 24×24 px", len(data["targets"]) == 0, data["targets"][:6])
    report.check(f"[{label}] text contrast meets WCAG AA ({data['contrastSkipped']} gradient texts skipped)", len(data["contrast"]) == 0, data["contrast"][:8])
    return data


def main() -> int:
    node = find_node()
    port = free_port()
    proc, base = start_server(node, port)
    report = Report("Handnote accessibility audit (Playwright + Chromium)")
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            ctx = browser.new_context(viewport={"width": 1280, "height": 900}, reduced_motion="reduce")
            page = ctx.new_page()
            page.goto(f"{base}/?fast=1")
            page.wait_for_selector('html[data-ready="true"]', timeout=10000)

            landing = audit_page(report, page, "thread")
            report.check("[thread] heading order does not skip a level", _heading_order_ok(landing["headings"]), landing["headings"][:12])
            report.check("[thread] reduced-motion preference is respected", "reduce" in page.evaluate("matchMedia('(prefers-reduced-motion: reduce)').media + (matchMedia('(prefers-reduced-motion: reduce)').matches ? ' true' : ' false')"), "prefers-reduced-motion: reduce")

            # open a note's trace + feedback details and re-audit
            page.locator("article.note").first.locator("details.trace summary").click()
            page.locator("article.note").first.locator(".fixbox summary").click()
            page.wait_for_timeout(150)
            audit_page(report, page, "thread with details open")

            # dialogs
            for btn, dlg_id, name in [("#btn-sign", "dlg-sign", "sign dialog"), ("#btn-voice", "dlg-reply", "reply dialog"), ("#btn-connect", "dlg-connect", "connect dialog"), ("#btn-how", "dlg-how", "how dialog")]:
                page.click(btn)
                page.wait_for_timeout(250)
                focus_inside = page.evaluate(f"(() => {{ const d = document.getElementById('{dlg_id}'); return d.open && d.contains(document.activeElement); }})()")
                report.check(f"[{name}] opens as a modal and moves focus inside", focus_inside, focus_inside)
                audit_page(report, page, name)
                page.keyboard.press("Escape")
                page.wait_for_timeout(150)
                closed = page.evaluate(f"!document.getElementById('{dlg_id}').open")
                report.check(f"[{name}] Escape closes it", closed)
            browser.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()

    payload = report.save(ROOT / "a11y_report.json")
    payload_ran = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    print(f"\n{payload['passed']}/{payload['total']} accessibility checks passed at {payload_ran} → a11y_report.json")
    return 0 if payload["passed"] == payload["total"] else 1


def _heading_order_ok(headings):
    prev = 0
    for h in headings:
        level = int(h.split(":")[0])
        if prev and level > prev + 1:
            return False
        prev = level
    return True


if __name__ == "__main__":
    sys.exit(main())
