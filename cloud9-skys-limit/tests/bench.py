"""Benchmark the QA bot across seeds (difficulty + balance check, no recording).

Usage: bench.py SEED1 SEED2 ... [--max 72]
Prints seconds survived, score, grazes, max chain, hits, overtime.
"""
import functools, http.server, socketserver, threading, os, sys, time, json
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', 'repo'))
seeds = [a for a in sys.argv[1:] if not a.startswith('--')]
max_s = 72.0
if '--max' in sys.argv:
    max_s = float(sys.argv[sys.argv.index('--max') + 1]); seeds = [s for s in seeds if s != str(max_s)]
if not seeds:
    seeds = ['STL26', 'AA11', 'BB22', 'CC33']

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass

httpd = socketserver.ThreadingTCPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=REPO))
threading.Thread(target=httpd.serve_forever, daemon=True).start()
base = f'http://127.0.0.1:{httpd.server_address[1]}/'

with sync_playwright() as p:
    b = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
    for seed in seeds:
        ctx = b.new_context(viewport={'width': 1280, 'height': 720})
        page = ctx.new_page()
        page.add_init_script(path=os.path.join(HERE, 'bot.js'))
        page.goto(base + '?seed=' + seed, wait_until='networkidle')
        page.wait_for_timeout(400)
        page.click('#btn-play')
        k = page.evaluate('__CLOSE_CALL__.renderer.k')
        hits = []
        page.evaluate("""() => { window.__H = []; const g = __CLOSE_CALL__.game; const oh = g.handlers.hit; g.handlers.hit = (e) => { window.__H.push({t:+g.elapsed.toFixed(1), hp:e.hp, kind:e.kind}); return oh(e); }; }""")
        t0 = time.time()
        while time.time() - t0 < max_s + 6:
            s = page.evaluate("(() => { const s = __CLOSE_CALL__.state; return {scr: __CLOSE_CALL__.screen, st: s.state, t: s.elapsed}; })()")
            if s['scr'] == 'over' or s['st'] == 'over':
                break
            if s['st'] == 'playing' and s['t'] >= max_s:
                break
            if s['scr'] == 'playing':
                t = page.evaluate("(() => { const t = __BOT__.decide(); return {x:t.x, y:t.y}; })()")
                page.mouse.move(t['x'] * k, t['y'] * k)
            page.wait_for_timeout(8)
        page.wait_for_timeout(1100)
        summ = page.evaluate('__CLOSE_CALL__.summary') or {}
        h = page.evaluate('window.__H')
        print(json.dumps({'seed': seed, 'survived': round(time.time() - t0 - 1.1, 1), 'time': summ.get('time'), 'score': summ.get('score'), 'rank': (summ.get('rank') or {}).get('name'), 'grazes': summ.get('grazes'), 'maxChain': summ.get('maxChain'), 'overtime': summ.get('overtime'), 'hits': h}, ensure_ascii=False))
        ctx.close()
    b.close()
httpd.shutdown()
