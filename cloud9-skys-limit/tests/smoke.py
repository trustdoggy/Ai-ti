"""Quick smoke check: load CLOSE CALL, report console errors, screenshot title."""
import functools, http.server, socketserver, threading, sys, os, time
from playwright.sync_api import sync_playwright

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'repo'))
SHOTS = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'shots'))
os.makedirs(SHOTS, exist_ok=True)

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass

def serve(port=0):
    handler = functools.partial(Quiet, directory=REPO)
    httpd = socketserver.ThreadingTCPServer(('127.0.0.1', port), handler)
    t = threading.Thread(target=httpd.serve_forever, daemon=True); t.start()
    return httpd, httpd.server_address[1]

httpd, port = serve()
base = f'http://127.0.0.1:{port}/'
print('serving', base)

logs = []
with sync_playwright() as p:
    b = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
    page = b.new_page(viewport={'width': 1440, 'height': 900})
    page.on('console', lambda m: logs.append(f'[{m.type}] {m.text}'))
    page.on('pageerror', lambda e: logs.append(f'[pageerror] {e}'))
    page.goto(base, wait_until='networkidle')
    page.wait_for_timeout(800)
    print('title:', page.title())
    print('screen:', page.evaluate('window.__CLOSE_CALL__ && __CLOSE_CALL__.screen'))
    print('state:', page.evaluate('window.__CLOSE_CALL__ && JSON.stringify({s:__CLOSE_CALL__.state.state, seed:__CLOSE_CALL__.seedToday(), arena:__CLOSE_CALL__.state.arena})'))
    page.screenshot(path=os.path.join(SHOTS, 'smoke-title.png'))
    page.click('#btn-play')
    page.wait_for_timeout(500)
    print('after play screen:', page.evaluate('__CLOSE_CALL__.screen'))
    page.wait_for_timeout(2200)
    print('playing screen:', page.evaluate('__CLOSE_CALL__.screen'), page.evaluate('JSON.stringify(__CLOSE_CALL__.state).slice(0,300)'))
    page.screenshot(path=os.path.join(SHOTS, 'smoke-play.png'))
    page.wait_for_timeout(1500)
    print('state2:', page.evaluate('(()=>{const s=__CLOSE_CALL__.state; return JSON.stringify({st:s.state, t:s.elapsed, score:s.score, hp:s.hp, hz:s.hazards})})()'))
    print('--- logs ---')
    for l in logs[:40]: print(l)
    b.close()
httpd.shutdown()
