"""Smoke-test the deployed GitHub Pages build (sub-path deployment)."""
import os, time, json
from playwright.sync_api import sync_playwright

URL = 'https://trustdoggy.github.io/Ai-ti/cloud9-skys-limit/'
HERE = os.path.dirname(os.path.abspath(__file__))

logs = []
with sync_playwright() as p:
    b = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
    ctx = b.new_context(viewport={'width': 1440, 'height': 900})
    page = ctx.new_page()
    page.add_init_script(path=os.path.join(HERE, 'bot.js'))
    page.on('console', lambda m: logs.append(f'[{m.type}] {m.text}') if m.type == 'error' else None)
    page.on('pageerror', lambda e: logs.append(f'[pageerror] {e}'))
    page.goto(URL, wait_until='networkidle')
    page.wait_for_timeout(900)
    print('title:', page.title())
    print('screen:', page.evaluate('__CLOSE_CALL__.screen'), 'seed:', page.evaluate('__CLOSE_CALL__.seedToday()'))
    print('fonts:', page.evaluate("""() => document.fonts.check('700 40px \"Chakra Petch\"') && document.fonts.check('700 40px \"JetBrains Mono\"')"""))
    page.screenshot(path=os.path.join(HERE, '..', 'screens', 'qa', 'live-title.png'))
    page.click('#btn-play')
    page.wait_for_timeout(2300)
    print('after play:', page.evaluate('__CLOSE_CALL__.screen'), 'state:', page.evaluate('__CLOSE_CALL__.state.state'))
    k = page.evaluate('__CLOSE_CALL__.renderer.k')
    t0 = time.time()
    while time.time() - t0 < 10:
        if page.evaluate('__CLOSE_CALL__.screen') != 'playing':
            break
        t = page.evaluate("(() => { const t = __BOT__.decide(); return {x:t.x, y:t.y}; })()")
        page.mouse.move(t['x'] * k, t['y'] * k)
        page.wait_for_timeout(8)
    s = page.evaluate('__CLOSE_CALL__.state')
    print('live play: t=%.1f score=%s grazes=%s hp=%s hazards=%d' % (s['elapsed'], s['score'], s['grazes'], s['hp'], len(s['hazards'])))
    # service worker / offline under sub-path
    page.evaluate("() => navigator.serviceWorker.ready.then(() => true)")
    page.wait_for_timeout(500)
    page.reload(wait_until='networkidle')
    page.wait_for_timeout(700)
    print('sw controller:', page.evaluate('!!navigator.serviceWorker.controller'))
    ctx.set_offline(True)
    try:
        page.reload(wait_until='load', timeout=15000)
        page.wait_for_timeout(700)
        print('offline reload ok:', page.evaluate("document.title.startsWith('CLOSE CALL') && !!window.__CLOSE_CALL__"))
    except Exception as e:
        print('offline reload FAILED:', str(e)[:200])
    ctx.set_offline(False)
    # board window
    bp = ctx.new_page()
    bp.goto(URL + '?board=1', wait_until='networkidle')
    bp.wait_for_timeout(500)
    bp.screenshot(path=os.path.join(HERE, '..', 'screens', 'qa', 'live-board.png'))
    print('board window title:', bp.title())
    print('console errors:', logs[:6])
    b.close()
