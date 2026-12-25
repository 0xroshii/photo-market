"""Record every Mandarin Snap word with Microsoft neural voices (edge-tts).

Reads the zh-CN pack embedded in mandarin/index.html (all photos, including the HSK 1 shift), then writes
    mandarin/audio/<voice>/<concept id>.mp3        normal speed (+0%)
    mandarin/audio/<voice>/<concept id>-slow.mp3   0.75x (-25%)
    mandarin/audio/manifest.json
and refreshes the inline clip list (<script id="photo-audio-clips">) that scripts/audio.js reads.
Existing clips are kept unless --force is given. Clips for words no longer in the pack are deleted.
With --ffmpeg <path>, each new clip is trimmed to 50 ms of leading and 150 ms of trailing silence
(edge-tts pads short words with over a second of silence) and kept as 24 kHz mono 48 kbps MP3.

    <python with edge_tts> scripts/generate-mandarin-audio.py [--force] [--ffmpeg /path/to/ffmpeg]
"""
import asyncio, base64, json, re, sys
from pathlib import Path
import edge_tts

ROOT = Path(__file__).resolve().parent.parent
PAGE = ROOT / 'mandarin' / 'index.html'
OUT = ROOT / 'mandarin' / 'audio'
VOICES = {'xiaoxiao': 'zh-CN-XiaoxiaoNeural', 'yunxi': 'zh-CN-YunxiNeural'}
RATES = {'': '+0%', '-slow': '-25%'}
TRIM = ('silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.05,areverse,'
        'silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.15,areverse')
FFMPEG = sys.argv[sys.argv.index('--ffmpeg') + 1] if '--ffmpeg' in sys.argv else None
TAG = re.compile(r'<script type="application/json" id="photo-audio-clips">.*?</script>\n?', re.S)


def words(html):
    data = json.loads(re.search(r'const data = (\{.*?\});\n', html, re.S).group(1))
    load = lambda key: json.loads(base64.b64decode(data[key][1]))
    pack, concepts = load('data/packs/zh-CN.json'), load('data/concepts.json')['concepts']
    out = []
    for c in concepts:
        e = pack['entries'].get(c['id'])
        if not e or not e.get('display'): continue
        assert re.fullmatch(r'[a-z0-9_-]+', c['id']), c['id']
        out.append({'id': c['id'], 'text': e.get('ttsText') or e['native'], 'pinyin': e['display'], 'english': e['english'], 'hsk1': bool(c.get('hsk'))})
    texts = [w['text'] for w in out]
    assert len(texts) == len(set(texts)), 'two concepts share a ttsText'
    return out


async def record(text, voice, rate, path, gate):
    async with gate:
        for attempt in range(4):
            try:
                tmp = path.with_suffix('.part')
                await edge_tts.Communicate(text, voice, rate=rate).save(str(tmp))
                if tmp.stat().st_size < 1000: raise RuntimeError('clip too small')
                if FFMPEG:
                    cut = path.with_suffix('.cut.mp3')
                    proc = await asyncio.create_subprocess_exec(FFMPEG, '-v', 'error', '-y', '-i', str(tmp), '-af', TRIM, '-ac', '1', '-ar', '24000', '-b:a', '48k', str(cut))
                    if await proc.wait() or cut.stat().st_size < 500: raise RuntimeError('ffmpeg trim failed')
                    tmp.unlink(); tmp = cut
                tmp.replace(path); return
            except Exception as e:
                if attempt == 3: raise RuntimeError(f'{path}: {e}')
                await asyncio.sleep(1 + attempt * 2)


async def main(force):
    html = PAGE.read_text()
    ws, jobs, gate = words(html), [], asyncio.Semaphore(8)
    for name, voice in VOICES.items():
        (OUT / name).mkdir(parents=True, exist_ok=True)
        for w in ws:
            for suffix, rate in RATES.items():
                path = OUT / name / f"{w['id']}{suffix}.mp3"
                if force or not path.exists(): jobs.append(record(w['text'], voice, rate, path, gate))
    print(f'{len(ws)} words ({sum(w["hsk1"] for w in ws)} in the HSK 1 shift), {len(jobs)} clips to record')
    await asyncio.gather(*jobs)
    keep = {f"{n}/{w['id']}{s}.mp3" for n in VOICES for w in ws for s in RATES}
    for old in OUT.glob('*/*.mp3'):
        if f'{old.parent.name}/{old.name}' not in keep: old.unlink()

    manifest = {'version': 1, 'base': 'audio/', 'voices': VOICES, 'rates': {'normal': RATES[''], 'slow': RATES['-slow']},
                'files': '<base><voice>/<id>.mp3, slow: <base><voice>/<id>-slow.mp3', 'words': ws}
    (OUT / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=1) + '\n')
    inline = {'base': 'audio/', 'voices': list(VOICES), 'clips': {w['text']: w['id'] for w in ws}}
    tag = '<script type="application/json" id="photo-audio-clips">' + json.dumps(inline, ensure_ascii=False, separators=(',', ':')) + '</script>\n'
    marker = '<script src="data:text/javascript;base64,'
    if TAG.search(html): html = TAG.sub(lambda m: tag, html, count=1)
    else:
        # Put the list just before the embedded audio.js so it is in the page when audio.js runs.
        audio = next(m.start() for m in re.finditer(re.escape(marker) + r'([^"]+)', html)
                     if base64.b64decode(m.group(1)).decode().startswith('// Photo Market audio:'))
        html = html[:audio] + tag + html[audio:]
    PAGE.write_text(html)
    size = sum(p.stat().st_size for p in OUT.glob('*/*.mp3'))
    print(f'{len(keep)} clips, {size / 1e6:.1f} MB in {OUT}')


if __name__ == '__main__':
    asyncio.run(main('--force' in sys.argv))
