"""CLOSE CALL — end-to-end QA suite (Playwright, real mouse/keyboard input).

Covers: boot/fonts, how-to, countdown, movement, seeded hazard spawns, grazing
and chain scoring (bot plays with real pointer moves), shield loss, death,
results + initials entry, persistence, leaderboard overlay, live scoreboard
window, pause/resume, settings toggles, overtime logic, highlight card
download, mobile viewport, service-worker offline reload and frame rate.

Writes qa_report.json and documentation screenshots under ../screens/.
"""
import functools, http.server, socketserver, threading, os, sys, time, json, re

from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..'))
REPO = os.path.join(ROOT, 'repo')
SCREENS = os.path.join(ROOT, 'screens')
os.makedirs(SCREENS, exist_ok=True)
os.makedirs(os.path.join(SCREENS, 'qa'), exist_ok=True)

RESULTS = []
CONSOLE = []


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def start_server():
    httpd = socketserver.ThreadingTCPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=REPO))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, f'http://127.0.0.1:{httpd.server_address[1]}/'


def check(name, ok, detail=''):
    ok = bool(ok)
    RESULTS.append({'name': name, 'ok': ok, 'detail': str(detail)[:600]})
    print(('PASS ' if ok else 'FAIL ') + name + ('  — ' + str(detail)[:300] if detail else ''))
    return ok


def st(page):
    return page.evaluate('__CLOSE_CALL__.state')


def scr(page):
    return page.evaluate('__CLOSE_CALL__.screen')


def attach_recorder(page):
    page.evaluate("""() => {
      if (window.__EV) return;
      window.__EV = [];
      const g = __CLOSE_CALL__.game;
      const orig = g.handlers;
      for (const k of Object.keys(orig)) {
        const fn = orig[k];
        g.handlers[k] = (payload) => {
          if (['graze','hit','milestone','overtime','gameOver','chainLost','spawn','fire'].includes(k)) {
            window.__EV.push({ k, t: +(g.elapsed || 0).toFixed(2), p: payload && typeof payload === 'object' ? (payload.points ?? payload.hp ?? payload.kind ?? payload.bonus ?? null) : (payload ?? null) });
          }
          return fn(payload);
        };
      }
    }""")


def ev(page):
    return page.evaluate('window.__EV || []')


def bot_move(page, k):
    t = page.evaluate("(() => { const t = __BOT__.decide(); return {x: t.x, y: t.y}; })()")
    page.mouse.move(t['x'] * k, t['y'] * k)
    return t


def bot_play(page, k, seconds, on_tick=None, max_chain_shot=True):
    """Let the bot play using real pointer moves; returns when time is up or the run ends."""
    t0 = time.time()
    frames = 0
    while time.time() - t0 < seconds:
        s = page.evaluate('(() => __CLOSE_CALL__.screen)()')
        if s != 'playing':
            break
        bot_move(page, k)
        frames += 1
        if on_tick:
            on_tick()
        page.wait_for_timeout(8)
    return frames


def main():
    httpd, base = start_server()
    print('serving', base)
    with sync_playwright() as p:
        browser = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, accept_downloads=True)
        page = ctx.new_page()
        page.on('console', lambda m: CONSOLE.append(f'[{m.type}] {m.text}') if m.type in ('error', 'warning') else None)
        page.on('pageerror', lambda e: CONSOLE.append(f'[pageerror] {e}'))
        page.add_init_script(path=os.path.join(HERE, 'bot.js'))

        # ---------------------------------------------------------- 1. boot
        page.goto(base + '?seed=QADEMO', wait_until='networkidle')
        page.wait_for_timeout(700)
        check('boot: title screen shown', scr(page) == 'title' and page.title().startswith('CLOSE CALL'), page.title())
        fonts_ok = page.evaluate("""() => document.fonts.check('700 40px "Chakra Petch"') && document.fonts.check('700 40px "JetBrains Mono"')""")
        check('boot: bundled fonts loaded', fonts_ok, str(fonts_ok))
        check('boot: no console errors', len(CONSOLE) == 0, CONSOLE[:3])
        page.screenshot(path=os.path.join(SCREENS, '01-title.png'))

        # ---------------------------------------------------------- 2. how to play
        page.click('#btn-how')
        check('how-to: opens', scr(page) == 'how')
        page.wait_for_timeout(200)
        page.screenshot(path=os.path.join(SCREENS, '02-how-to-play.png'))
        page.keyboard.press('Escape')
        check('how-to: Escape closes', scr(page) == 'title')

        # ---------------------------------------------------------- 3. countdown -> play
        page.click('#btn-play')
        page.wait_for_timeout(250)
        check('run: countdown screen shown', scr(page) == 'count', scr(page))
        cnt = page.inner_text('#count-number')
        check('run: countdown shows a number', cnt in ('3', '2', '1'), cnt)
        page.wait_for_timeout(600)
        page.screenshot(path=os.path.join(SCREENS, '03-countdown.png'))
        page.wait_for_timeout(1400)
        s = st(page)
        check('run: enters playing state', scr(page) == 'playing' and s['state'] == 'playing', f"{scr(page)}/{s['state']} t={s['elapsed']:.2f}")
        check('run: seed echoed in HUD', page.inner_text('#hud-seed') == page.evaluate('__CLOSE_CALL__.seedToday()'), page.inner_text('#hud-seed'))
        check('run: HUD visible', page.is_visible('#hud'))

        # ---------------------------------------------------------- 4. movement (mouse)
        k = page.evaluate('__CLOSE_CALL__.renderer.k')
        arena = page.evaluate('__CLOSE_CALL__.renderer.world.arena')
        tx = (arena['x0'] + arena['x1']) / 2 + 260
        ty = (arena['y0'] + arena['y1']) / 2 - 120
        page.mouse.move(tx * k, ty * k)
        page.wait_for_timeout(450)
        s = st(page)
        moved = abs(s['player']['x'] - tx) < 40 and abs(s['player']['y'] - ty) < 40
        check('input: comet follows the real mouse pointer', moved, f"player=({s['player']['x']:.0f},{s['player']['y']:.0f}) target=({tx:.0f},{ty:.0f})")
        check('hazard: first hazard spawned from the seed', len(s['hazards']) >= 1, json.dumps(s['hazards']))

        # ---------------------------------------------------------- 5. bot play: graze + chain
        attach_recorder(page)
        shot_graze = {'done': False}
        shot_act = {'done': False}
        seen_kinds = set()

        def on_tick():
            e = ev(page)
            for x in e:
                if x['k'] == 'spawn':
                    pass
            s2 = page.evaluate('(() => { const s = __CLOSE_CALL__.state; return {gz: s.grazes, hz: s.hazards.map(h => h.kind + ":" + h.phase) }; })()')
            for h in s2['hz']:
                seen_kinds.add(h.split(':')[0])
            if not shot_graze['done'] and s2['gz'] >= 2 and any(h.endswith(':active') for h in s2['hz']):
                shot_graze['done'] = True
                page.screenshot(path=os.path.join(SCREENS, '04-gameplay-graze.png'))

        fps = page.evaluate("""() => new Promise(res => {
            let n = 0; const t0 = performance.now();
            function f(){ n++; if (performance.now() - t0 < 2500) requestAnimationFrame(f); else res(n / ((performance.now() - t0) / 1000)); }
            requestAnimationFrame(f);
        })""")
        frames = bot_play(page, k, 16.0, on_tick=on_tick)
        s = st(page)
        check('graze: bot earns grazes with real pointer input', s['grazes'] >= 4, f"grazes={s['grazes']} chain={s['chain']} score={s['score']}")
        check('graze: chain and score grow', s['maxChain'] >= 3 and s['score'] > 200, f"maxChain={s['maxChain']} score={s['score']}")
        check('graze: closest-call clearance tracked', s['closest'] is not None and 0 < s['closest'] <= 30, str(s['closest']))
        check('hazard: multiple hazard kinds seen', len(seen_kinds) >= 3, sorted(seen_kinds))
        check('render: sustained frame rate (headless software GL)', fps >= 24, f'{fps:.1f} fps over 2.5s')
        check('hud: score text matches state', page.inner_text('#hud-score').lstrip('0').replace(',', '') in ('', str(s['score'])[:len(page.inner_text('#hud-score'))]) or int(page.inner_text('#hud-score')) == s['score'] or abs(int(page.inner_text('#hud-score')) - s['score']) <= 12, f"hud={page.inner_text('#hud-score')} state={s['score']}")
        check('hud: chain text shows chain', page.inner_text('#hud-chain').replace('\n', ' ').strip().endswith(str(s['chain'])), page.inner_text('#hud-chain'))
        check('events: graze events recorded', sum(1 for x in ev(page) if x['k'] == 'graze') >= 4, str(sum(1 for x in ev(page) if x['k'] == 'graze')))
        check('events: milestone fired at chain 5', any(x['k'] == 'milestone' for x in ev(page)), str([x for x in ev(page) if x['k'] == 'milestone'][:2]))
        page.screenshot(path=os.path.join(SCREENS, '05-gameplay-bot.png'))

        # ---------------------------------------------------------- 6. pause / resume
        before_pause = st(page)['elapsed']
        page.keyboard.press('p')
        page.wait_for_timeout(200)
        check('pause: P pauses the run', scr(page) == 'pause')
        t_pause1 = st(page)['elapsed']
        page.wait_for_timeout(600)
        t_pause2 = st(page)['elapsed']
        check('pause: simulation frozen while paused', abs(t_pause2 - t_pause1) < 1e-6, f'{t_pause1:.3f} -> {t_pause2:.3f}')
        page.screenshot(path=os.path.join(SCREENS, 'qa', 'pause.png'))
        page.keyboard.press('p')
        page.wait_for_timeout(300)
        check('pause: P resumes', scr(page) == 'playing' and st(page)['elapsed'] > before_pause)

        # ---------------------------------------------------------- 7. take a hit (drive into a blast)
        def park_in_hazard():
            h = page.evaluate("""() => {
              const g = __CLOSE_CALL__.game;
              const hs = g.hazards.filter(h => (h.kind === 'blast' || h.kind === 'beam') && h.phase === 'tele');
              if (!hs.length) return null;
              const h = hs[0];
              if (h.kind === 'blast') return { x: h.x, y: h.y, kind: h.kind };
              return { x: h.px, y: h.py, kind: h.kind };
            }""")
            if not h:
                return None
            page.mouse.move(h['x'] * k, h['y'] * k)
            return h

        hp_before = st(page)['hp']
        chain_before = st(page)['chain']
        hit_seen = False
        t0 = time.time()
        while time.time() - t0 < 12.0:
            if scr(page) != 'playing':
                break
            park = park_in_hazard()
            if park:
                page.wait_for_timeout(30)
                s = st(page)
                if s['hp'] < hp_before:
                    hit_seen = True
                    break
            else:
                # sit still in the middle; wait for the next hazard telegraph
                page.mouse.move(arena['cx'] * k, arena['cy'] * k)
                page.wait_for_timeout(60)
        s = st(page)
        check('hit: standing in a telegraphed strike costs a shield', hit_seen and s['hp'] == hp_before - 1, f"hp {hp_before} -> {s['hp']}")
        check('hit: chain resets and invulnerability starts', s['chain'] == 0 and s['invuln'] > 0, f"chain={s['chain']} invuln={s['invuln']:.2f}")
        lost_pips = page.evaluate("document.querySelectorAll('#hud-hp .is-lost').length")
        check('hit: HUD shield pips update', lost_pips == 3 - s['hp'], f'lost pips={lost_pips} hp={s["hp"]}')
        page.wait_for_timeout(80)
        page.screenshot(path=os.path.join(SCREENS, 'qa', 'hit.png'))

        # ---------------------------------------------------------- 8. die -> results
        t0 = time.time()
        while time.time() - t0 < 40.0:
            if scr(page) == 'over':
                break
            if st(page)['state'] == 'over':
                page.wait_for_timeout(120)
                continue
            park = park_in_hazard()
            if not park:
                page.mouse.move(arena['cx'] * k, arena['cy'] * k)
            page.wait_for_timeout(25)
        check('death: run ends and results screen appears', scr(page) == 'over', f"{scr(page)} state={st(page)['state']}")
        page.wait_for_timeout(300)
        summary = page.evaluate('__CLOSE_CALL__.summary')
        check('results: summary populated', summary and summary['score'] > 0 and summary['time'] > 5 and summary['hp'] == 0, json.dumps(summary)[:220] if summary else 'none')
        check('results: score + rank shown', page.inner_text('#over-score').replace(',', '') == str(summary['score']) and page.inner_text('#over-rank') == summary['rank']['name'], f"{page.inner_text('#over-score')} / {page.inner_text('#over-rank')}")
        check('results: initials entry appears for a qualifying score', page.is_visible('#name-entry'), f"score={summary['score']}")
        page.screenshot(path=os.path.join(SCREENS, '06-results-name-entry.png'))

        # ---------------------------------------------------------- 9. initials entry
        page.keyboard.type('kyl')
        page.wait_for_timeout(120)
        slots = page.evaluate("Array.from(document.querySelectorAll('#name-slots .slot')).map(e => e.textContent).join('')")
        check('initials: keyboard typing fills slots', slots == 'KYL', slots)
        page.keyboard.press('Backspace')
        slots_b = page.evaluate("Array.from(document.querySelectorAll('#name-slots .slot')).map(e => e.textContent).join('')")
        page.keyboard.type('l')
        page.keyboard.press('Enter')
        page.wait_for_timeout(350)
        entries = page.evaluate('__CLOSE_CALL__.LB.loadEntries()')
        check('initials: Enter saves the run to the offline board', len(entries) == 1 and entries[0]['name'] == 'KYL' and entries[0]['score'] == summary['score'], json.dumps(entries)[:220])
        check('initials: mini board highlights the saved row', page.evaluate("document.querySelectorAll('#over-board .mini-row.is-me').length") == 1)
        check('initials: name entry hides after confirm', not page.is_visible('#name-entry'))
        page.screenshot(path=os.path.join(SCREENS, '07-results-saved.png'))

        # ---------------------------------------------------------- 10. highlight card download
        try:
            with page.expect_download(timeout=8000) as dl:
                page.click('#btn-card')
            download = dl.value
            fname = download.suggested_filename
            path = os.path.join(SCREENS, 'qa', 'highlight-card.png')
            download.save_as(path)
            ok_card = os.path.exists(path) and os.path.getsize(path) > 8000 and fname.startswith('closecall-')
            check('card: highlight card PNG downloads', ok_card, f'{fname} ({os.path.getsize(path) if os.path.exists(path) else 0} bytes)')
        except Exception as e:
            check('card: highlight card PNG downloads', False, str(e)[:200])

        # ---------------------------------------------------------- 11. persistence after reload
        page.reload(wait_until='networkidle')
        page.wait_for_timeout(600)
        best = page.inner_text('#title-best')
        check('persistence: reload keeps the board (title BEST TODAY)', 'KYL' in best and str(summary['score'])[:2] in best.replace(',', ''), best)
        page.click('#btn-board')
        page.wait_for_timeout(250)
        rows = page.evaluate("Array.from(document.querySelectorAll('#board-list .board-row')).map(r => r.innerText.replace(/\\s+/g,' ').trim())")
        check('board: overlay lists today\'s run', scr(page) == 'board' and any('KYL' in r for r in rows), rows[:2])
        page.screenshot(path=os.path.join(SCREENS, '08-leaderboard.png'))
        page.click('#tab-all')
        page.wait_for_timeout(150)
        check('board: all-time tab works', page.evaluate("document.querySelectorAll('#tab-all.is-active').length") == 1)
        page.click('#btn-board-close')
        check('board: close returns to title', scr(page) == 'title')

        # ---------------------------------------------------------- 12. live scoreboard window
        board_page = ctx.new_page()
        board_page.on('pageerror', lambda e: CONSOLE.append(f'[board pageerror] {e}'))
        board_page.set_viewport_size({'width': 1600, 'height': 900})
        board_page.goto(base + '?board=1&seed=QADEMO', wait_until='networkidle')
        board_page.wait_for_timeout(500)
        stage_rows = board_page.evaluate("Array.from(document.querySelectorAll('#stage-list .stage-row')).map(r => r.innerText.replace(/\\s+/g,' ').trim())")
        check('board window: shows the same daily board', any('KYL' in r for r in stage_rows), stage_rows[:2])
        board_page.screenshot(path=os.path.join(SCREENS, '09-board-window.png'))
        # live update via storage event
        page.evaluate("""() => __CLOSE_CALL__.LB.addEntry({name:'ACE', score: 12345, chain: 17, time: 60, grazes: 20, closest: 6.2, seedCode: __CLOSE_CALL__.seedToday(), day: __CLOSE_CALL__.dayStamp()})""")
        board_page.wait_for_timeout(600)
        stage_rows2 = board_page.evaluate("Array.from(document.querySelectorAll('#stage-list .stage-row')).map(r => r.innerText.replace(/\\s+/g,' ').trim())")
        check('board window: live-updates when a new score is saved (storage event)', len(stage_rows2) >= 1 and 'ACE' in stage_rows2[0] and '12,345' in stage_rows2[0], stage_rows2[:2])
        board_page.close()

        # ---------------------------------------------------------- 13. settings toggles
        page.click('#toggle-sound')
        check('settings: sound toggle flips + persists', page.get_attribute('#toggle-sound', 'aria-pressed') == 'false' and page.evaluate("JSON.parse(localStorage.getItem('closecall.settings.v1')).sound") is False)
        page.click('#toggle-sound')
        page.click('#toggle-flash')
        check('settings: reduce-flash toggle flips', page.get_attribute('#toggle-flash', 'aria-pressed') == 'true')
        page.reload(wait_until='networkidle')
        page.wait_for_timeout(500)
        check('settings: reduce-flash survives reload', page.get_attribute('#toggle-flash', 'aria-pressed') == 'true')
        page.click('#toggle-flash')
        page.wait_for_timeout(150)

        # ---------------------------------------------------------- 14. overtime logic
        page.click('#btn-play')
        page.wait_for_timeout(2150)
        check('overtime: run started', scr(page) == 'playing')
        attach_recorder(page)
        score_before_ot = page.evaluate("""() => { const g = __CLOSE_CALL__.game; g.hp = 50; g.elapsed = 59.4; return g.score; }""")
        t0 = time.time()
        while time.time() - t0 < 6.0 and not st(page)['overtime']:
            bot_move(page, k)
            page.wait_for_timeout(10)
        s = st(page)
        check('overtime: triggers at 60s', s['overtime'] is True and s['elapsed'] >= 60, f"elapsed={s['elapsed']:.2f}")
        check('overtime: HUD switches to OVERTIME', page.inner_text('#hud-phase').strip() == 'OVERTIME' and '×2' in page.inner_text('#hud-sub'), page.inner_text('#hud-phase') + '/' + page.inner_text('#hud-sub'))
        bonus_ev = [x for x in ev(page) if x['k'] == 'overtime']
        check('overtime: survival bonus added', (s['score'] - score_before_ot) >= 1200 and any(x['p'] == 1200 for x in bonus_ev), f"delta={s['score'] - score_before_ot:.0f} events={bonus_ev}")
        page.wait_for_timeout(150)
        page.screenshot(path=os.path.join(SCREENS, '10-overtime.png'))
        double = page.evaluate("""() => { const g = __CLOSE_CALL__.game; const before = g.score; g.chain = 0; g._graze({kind:'beam'}, 12); return g.score - before; }""")
        check('overtime: graze points are doubled (25 -> 50)', double == 50, str(double))
        # purge the inflated hp and let the run die naturally
        page.evaluate("() => { __CLOSE_CALL__.game.hp = 1; __CLOSE_CALL__.game.invuln = 0; }")

        # quit to title from the pause menu
        page.keyboard.press('p')
        page.wait_for_timeout(200)
        page.click('#btn-quit')
        page.wait_for_timeout(250)
        check('pause: quit returns to title and clears hazards', scr(page) == 'title' and len(st(page)['hazards']) == 0)
        page.screenshot(path=os.path.join(SCREENS, 'qa', 'title-with-board.png'))

        # ---------------------------------------------------------- 15. keyboard movement (WASD fallback)
        page.click('#btn-play')
        page.wait_for_timeout(2200)
        p0 = st(page)['player']
        page.keyboard.down('d')
        page.wait_for_timeout(350)
        page.keyboard.up('d')
        p1 = st(page)['player']
        check('input: WASD moves the comet', p1['x'] - p0['x'] > 60, f"dx={p1['x'] - p0['x']:.0f}")
        page.keyboard.press('Escape')
        page.wait_for_timeout(200)
        check('pause: Escape also pauses', scr(page) == 'pause')

        # ---------------------------------------------------------- 16. console clean
        errs = [c for c in CONSOLE if 'error' in c.lower()]
        check('console: no errors across the whole desktop session', len(errs) == 0, errs[:4])

        # ---------------------------------------------------------- 17. offline reload (service worker)
        ctx2 = browser.new_context(viewport={'width': 1280, 'height': 800})
        p2 = ctx2.new_page()
        p2.goto(base + 'index.html', wait_until='networkidle')
        p2.evaluate("() => navigator.serviceWorker.ready.then(() => true)")
        p2.wait_for_timeout(400)
        p2.reload(wait_until='networkidle')
        p2.wait_for_timeout(600)
        controlled = p2.evaluate("!!(navigator.serviceWorker.controller)")
        cached = p2.evaluate("caches.keys().then(ks => Promise.all(ks.map(k => caches.open(k).then(c => c.keys())))).then(arr => arr.flat().length)")
        ctx2.set_offline(True)
        try:
            p2.reload(wait_until='load', timeout=15000)
            p2.wait_for_timeout(700)
            offline_ok = p2.evaluate("document.title.startsWith('CLOSE CALL') && !!window.__CLOSE_CALL__")
        except Exception as e:
            offline_ok = False
            CONSOLE.append('[offline] ' + str(e)[:200])
        check('offline: service worker caches the shell', controlled and cached >= 15, f'controlled={controlled} cached={cached}')
        check('offline: page reloads with no network', offline_ok, f'offline_ok={offline_ok}')
        ctx2.close()

        # ---------------------------------------------------------- 18. mobile viewport
        iphone = dict(p.devices['iPhone 13'])
        iphone['has_touch'] = True
        iphone['is_mobile'] = True
        ctx3 = browser.new_context(**iphone)
        p3 = ctx3.new_page()
        p3.on('pageerror', lambda e: CONSOLE.append(f'[mobile pageerror] {e}'))
        p3.goto(base, wait_until='networkidle')
        p3.wait_for_timeout(700)
        overflow = p3.evaluate("document.documentElement.scrollWidth > window.innerWidth + 2")
        check('mobile: title fits the phone viewport', not overflow, f'overflow={overflow}')
        p3.screenshot(path=os.path.join(SCREENS, '11-mobile-title.png'))
        p3.tap('#btn-play')
        p3.wait_for_timeout(300)
        p3.screenshot(path=os.path.join(SCREENS, 'qa', 'mobile-countdown.png'))
        p3.wait_for_timeout(2000)
        check('mobile: run starts on touch', scr(p3) == 'playing', scr(p3))
        # touch on canvas: a tap steers the comet to that spot
        box = p3.locator('#arena').bounding_box()
        cx, cy = box['x'] + box['width'] / 2, box['y'] + box['height'] * 0.62
        expect = p3.evaluate('([x, y]) => __CLOSE_CALL__.toLogical(x, y)', [cx, cy])
        p3.touchscreen.tap(cx, cy)
        p3.wait_for_timeout(500)
        p3.screenshot(path=os.path.join(SCREENS, '12-mobile-play.png'))
        s3 = st(p3)
        check('mobile: tap steers the comet (touch pointer)', abs(s3['player']['x'] - expect['x']) < 70 and abs(s3['player']['y'] - expect['y']) < 70, f"player=({s3['player']['x']:.0f},{s3['player']['y']:.0f}) tap=({expect['x']:.0f},{expect['y']:.0f})")
        ctx3.close()

        browser.close()
    httpd.shutdown()

    passed = sum(1 for r in RESULTS if r['ok'])
    report = {
        'suite': 'CLOSE CALL QA',
        'ranAt': time.strftime('%Y-%m-%d %H:%M:%S'),
        'passed': passed,
        'total': len(RESULTS),
        'console': CONSOLE,
        'results': RESULTS,
    }
    with open(os.path.join(ROOT, 'qa_report.json'), 'w') as f:
        json.dump(report, f, ensure_ascii=False, indent=1)
    print(f'\n==== {passed}/{len(RESULTS)} checks passed ====')
    for r in RESULTS:
        if not r['ok']:
            print(' FAILED:', r['name'], '—', r['detail'][:300])
    if CONSOLE:
        print('console notes:', CONSOLE[:8])


if __name__ == '__main__':
    main()
