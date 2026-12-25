"""Play Mandarin Snap in Chromium and check the recorded-voice wiring.

    uv run --no-project --with playwright python scripts/verify-mandarin.py

Serves the repo locally, then checks: recorded clips play first (both voices, normal and slow), the
Slow buttons and the Slow audio setting, the device-voice fallback when clips are unreachable, photo
matching and the HSK 1 shift, another language still using the device voice, and zero console errors.
"""
import functools, http.server, json, threading
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
MANIFEST = json.loads((ROOT / 'mandarin/audio/manifest.json').read_text())
WORDS = {w['id']: w for w in MANIFEST['words']}
HSK1 = {w['id'] for w in MANIFEST['words'] if w['hsk1']}
SPY = """window.played = []; window.said = [];
HTMLMediaElement.prototype.play = function () { played.push(this.src.split('/mandarin/')[1]); return Promise.resolve(); };
if (window.speechSynthesis) speechSynthesis.speak = u => said.push(u.text);"""

server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(ROOT)))
server.RequestHandlerClass.log_message = lambda *a: None
threading.Thread(target=server.serve_forever, daemon=True).start()
BASE = f'http://127.0.0.1:{server.server_port}'
errors, clip_status = [], {}


def open_page(b, path, dead_audio=False):
    c = b.new_context(viewport={'width': 390, 'height': 844}, service_workers='block')
    c.add_init_script(SPY)
    if dead_audio: c.route('**/mandarin/audio/**', lambda r: r.abort())
    g = c.new_page(); g.set_default_timeout(8000)
    g.on('pageerror', lambda e: errors.append(f'{path}: {e}'))
    g.on('console', lambda m: errors.append(f'{path}: {m.text}') if m.type == 'error' and not dead_audio else None)
    g.on('response', lambda r: clip_status.__setitem__(r.url.split('/mandarin/')[-1], r.status) if '/mandarin/audio/' in r.url else None)
    g.goto(BASE + path); g.locator('#startBtn').wait_for(state='visible')
    return c, g


def last(g): return g.evaluate('played[played.length - 1]')
def order(g): return g.evaluate('__GA__.state().order')
def pick(g, right=True):
    o = order(g); slot = next(i for i, id in enumerate(o['cards']) if (id == o['target']) == right)
    g.click(f'#cards [data-ga-action="slot-{slot}"]'); return o


with sync_playwright() as p:
    b = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])

    # HSK 1 shift with recorded voices
    c, g = open_page(b, '/mandarin/?fast=1&seed=7')
    assert g.evaluate('PhotoAudio.voice.clips') is True, 'clip list not found in page'
    g.evaluate("document.querySelector('#shiftRow [data-shift=hsk1]').click()"); g.click('#startBtn'); g.wait_for_function('played.length > 0')
    targets, voices = [], set()
    for n in range(8):
        g.wait_for_function('__GA__.state().order && document.querySelectorAll("#cards [data-ga-action]").length > 1')
        o = order(g); targets.append(o['target'])
        g.click('#listenBtn'); src = last(g); voice, name = src.split('/')[1], src.split('/')[2]
        assert src == f"audio/{voice}/{o['target']}.mp3", (src, o['target']); voices.add(voice)
        g.click('#slowBtn'); assert last(g) == f"audio/{voice}/{o['target']}-slow.mp3", last(g)
        no = g.evaluate('__GA__.state().orderNo'); pick(g); g.wait_for_function(f'__GA__.state().orderNo > {no}')
    assert set(targets) <= HSK1, ('non-HSK 1 word in HSK 1 shift', set(targets) - HSK1)
    assert g.evaluate('said.length') == 0, ('device voice used while clips work', g.evaluate('said'))
    assert voices == {'xiaoxiao', 'yunxi'}, voices
    print(f'HSK 1 shift: matched {len(targets)} photos ({", ".join(WORDS[t]["pinyin"] for t in targets)}); both voices heard')

    c.close()

    # A wrong photo opens the correction panel (normal speed only: ?fast=1 skips it); Hear and Slow replay that word.
    c, g = open_page(b, '/mandarin/?seed=7'); g.click('#startBtn')
    g.wait_for_function('__GA__.state().order && document.querySelectorAll("#cards [data-ga-action]").length > 1')
    o = pick(g, right=False); g.locator('#fix').wait_for(state='visible')
    g.click('#fixHear'); assert last(g).endswith(f"/{o['target']}.mp3"), last(g)
    g.click('#fixSlow'); assert last(g).endswith(f"/{o['target']}-slow.mp3"), last(g)
    g.click('#fixOk')
    # The Slow audio setting switches every clip to the slow file.
    g.click('#pauseBtn') if g.locator('#pauseBtn').is_visible() else None
    g.evaluate("document.querySelector('#settingsBtn').click()"); g.locator('#settings').wait_for(state='visible')
    assert 'Recorded voices play first' in g.locator('#voiceNote').inner_text()
    g.check('#setSlow'); g.click('#settingsDone')
    if g.locator('#resumeBtn').is_visible(): g.click('#resumeBtn')
    g.wait_for_function('__GA__.state().order')
    g.click('#listenBtn'); assert last(g).endswith('-slow.mp3'), last(g)
    print('Correction panel Hear/Slow and the Slow audio setting play the right clips')

    # Clips decode in the browser and every requested clip was served.
    ok = g.evaluate("""src => new Promise(r => { const a = new Audio(src); a.oncanplaythrough = () => r(a.duration); a.onerror = () => r(-1); a.load(); })""", 'audio/yunxi/supermarket-slow.mp3')
    assert ok > 0.2, ok
    bad = {k: v for k, v in clip_status.items() if v not in (200, 206, 304)}
    assert not bad, bad
    print(f'{len(clip_status)} clip requests served; sample decodes ({ok:.2f}s)')
    c.close()

    # Clips unreachable (offline, missing): the device voice takes over.
    c, g = open_page(b, '/mandarin/?fast=1&seed=3', dead_audio=True)
    g.click('#startBtn'); g.wait_for_function('__GA__.state().order')
    target = order(g)['target']; g.click('#listenBtn'); g.wait_for_function('said.length > 0')
    assert g.evaluate('said[said.length - 1]') == WORDS[target]['text'], (g.evaluate('said'), WORDS[target]['text'])
    print(f'Fallback: device voice said {WORDS[target]["text"]} when its clip failed')
    c.close()

    # Another language is untouched: no clip list, device voice only.
    c, g = open_page(b, '/spanish/?fast=1')
    assert g.evaluate('PhotoAudio.voice.clips') is False
    g.click('#startBtn'); g.wait_for_function('__GA__.state().order'); g.click('#listenBtn'); g.wait_for_function('said.length > 0')
    assert g.evaluate('played.length') == 0
    print('Spanish Snap still uses the device voice')
    c.close()

server.shutdown()
assert not errors, errors
print('PASS: zero console errors')
