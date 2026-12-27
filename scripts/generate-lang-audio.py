"""Record Photo Market language packs (Thai, Greek) with Microsoft neural voices (edge-tts).

Reads the pack embedded in <lang>/index.html, then writes
    <lang>/audio/<voice>/<clip id>.mp3        normal speed (+0%)
    <lang>/audio/<voice>/<clip id>-slow.mp3   0.75x (-25%)
    <lang>/audio/manifest.json
and refreshes the inline clip list (<script id="photo-audio-clips">) right before the embedded
scripts/audio.js block so PhotoAudio plays recorded clips first and falls back to speechSynthesis.

Existing clips (> 500 B) are kept unless --force is given. Clips for words no longer in the pack
are deleted. Each new clip is trimmed with ffmpeg to 50 ms leading / 150 ms trailing silence and
encoded as 24 kHz mono 48 kbps MP3.

Transient edge-tts errors (e.g. WebSocket 1006 or short-word failures) are handled with retries,
ffmpeg atempo=0.75 fallback for slow clips, and sibling-voice fallback so 100% of clips are built.

Usage:
    uv run --no-project --with edge-tts python scripts/generate-lang-audio.py [thai] [greek] [--force] [--ffmpeg /path/to/ffmpeg]
"""
import argparse
import asyncio
import base64
import json
import re
import shutil
import sys
from pathlib import Path
import edge_tts

ROOT = Path(__file__).resolve().parent.parent

LANGS = {
    'thai': {
        'dir': 'thai',
        'lang': 'th-TH',
        'pack': 'data/packs/th-TH.json',
        'voices': {
            'premwadee': 'th-TH-PremwadeeNeural',
            'niwat': 'th-TH-NiwatNeural',
        },
    },
    'greek': {
        'dir': 'greek',
        'lang': 'el-GR',
        'pack': 'data/packs/el-GR.json',
        'voices': {
            'athina': 'el-GR-AthinaNeural',
            'nestoras': 'el-GR-NestorasNeural',
        },
    },
}

RATES = {'': '+0%', '-slow': '-25%'}
TRIM = (
    'silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.05,'
    'areverse,'
    'silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.15,'
    'areverse'
)
TAG = re.compile(r'<script type="application/json" id="photo-audio-clips">.*?</script>\n?', re.S)
MIN_BYTES = 500


def load_words(html: str, pack_key: str):
    m = re.search(r'const data = (\{.*?\});\n', html, re.S)
    if not m:
        raise RuntimeError('Could not locate embedded const data = {...}; in HTML')
    data = json.loads(m.group(1))
    load = lambda key: json.loads(base64.b64decode(data[key][1]))
    pack = load(pack_key)
    concepts = load('data/concepts.json')['concepts']

    words = []
    seen_text = {}
    duplicates = {}
    for c in concepts:
        e = pack['entries'].get(c['id'])
        if not e or not e.get('display'):
            continue
        assert re.fullmatch(r'[a-z0-9_-]+', c['id']), c['id']
        text = (e.get('ttsText') or e['native']).strip()
        if text in seen_text:
            canonical_id = seen_text[text]
            duplicates.setdefault(text, [canonical_id]).append(c['id'])
            words.append({
                'id': c['id'],
                'clip': canonical_id,
                'text': text,
                'display': e['display'],
                'english': e['english'],
            })
        else:
            seen_text[text] = c['id']
            words.append({
                'id': c['id'],
                'text': text,
                'display': e['display'],
                'english': e['english'],
            })

    # Unique clips to record (canonical concept id -> text)
    unique_clips = []
    seen_ids = set()
    for w in words:
        cid = w.get('clip', w['id'])
        if cid not in seen_ids:
            seen_ids.add(cid)
            unique_clips.append((cid, w['text']))
    return words, unique_clips, duplicates


async def run_ffmpeg(ffmpeg: str, args: list[str]) -> bool:
    proc = await asyncio.create_subprocess_exec(
        ffmpeg, '-v', 'error', '-y', *args,
        stdout=asyncio.subprocess.DEVNULL,
        stderr=asyncio.subprocess.PIPE,
    )
    _, _ = await proc.communicate()
    return proc.returncode == 0


async def trim_mp3(ffmpeg: str, src: Path, dst: Path, extra_filter: str | None = None) -> bool:
    af = f'{extra_filter},{TRIM}' if extra_filter else TRIM
    if await run_ffmpeg(ffmpeg, ['-i', str(src), '-af', af, '-ac', '1', '-ar', '24000', '-b:a', '48k', str(dst)]):
        if dst.exists() and dst.stat().st_size > MIN_BYTES:
            return True
    # Fallback without silenceremove in case a very short word got trimmed below threshold.
    if extra_filter:
        ok = await run_ffmpeg(ffmpeg, ['-i', str(src), '-af', extra_filter, '-ac', '1', '-ar', '24000', '-b:a', '48k', str(dst)])
    else:
        ok = await run_ffmpeg(ffmpeg, ['-i', str(src), '-ac', '1', '-ar', '24000', '-b:a', '48k', str(dst)])
    return ok and dst.exists() and dst.stat().st_size > MIN_BYTES


async def record_one(text: str, voice: str, rate: str, path: Path, ffmpeg: str | None, gate: asyncio.Semaphore, attempts: int = 5) -> tuple[bool, str | None]:
    async with gate:
        last_err = None
        for attempt in range(attempts):
            tmp = path.with_suffix('.part')
            cut = path.with_suffix('.cut.mp3')
            try:
                await edge_tts.Communicate(text, voice, rate=rate).save(str(tmp))
                if not tmp.exists() or tmp.stat().st_size <= MIN_BYTES:
                    raise RuntimeError(f'clip too small ({tmp.stat().st_size if tmp.exists() else 0} B)')
                if ffmpeg:
                    if not await trim_mp3(ffmpeg, tmp, cut):
                        raise RuntimeError('ffmpeg trim failed')
                    tmp.unlink(missing_ok=True)
                    cut.replace(path)
                else:
                    tmp.replace(path)
                return True, None
            except Exception as e:
                last_err = str(e)
                tmp.unlink(missing_ok=True)
                cut.unlink(missing_ok=True)
                if attempt + 1 < attempts:
                    await asyncio.sleep(1.0 + attempt * 1.5)
        return False, last_err


async def build_language(lang_key: str, force: bool, ffmpeg: str | None, concurrency: int):
    cfg = LANGS[lang_key]
    page = ROOT / cfg['dir'] / 'index.html'
    out = ROOT / cfg['dir'] / 'audio'
    voices = cfg['voices']
    voice_names = list(voices.keys())

    html = page.read_text()
    words, unique_clips, duplicates = load_words(html, cfg['pack'])
    if duplicates:
        print(f'[{lang_key}] Deduplicated {len(duplicates)} shared ttsText entries: {duplicates}')
    else:
        print(f'[{lang_key}] {len(words)} words, 0 duplicate ttsText entries')

    for name in voice_names:
        (out / name).mkdir(parents=True, exist_ok=True)

    gate = asyncio.Semaphore(concurrency)
    fallbacks = []

    # Phase 1: normal-speed clips (+0%)
    normal_tasks = []
    for name, voice in voices.items():
        for cid, text in unique_clips:
            path = out / name / f'{cid}.mp3'
            if force or not (path.exists() and path.stat().st_size > MIN_BYTES):
                normal_tasks.append((name, voice, cid, text, path))

    print(f'[{lang_key}] Recording {len(normal_tasks)} normal clips across {voice_names}...')
    normal_results = await asyncio.gather(
        *(record_one(text, voice, RATES[''], path, ffmpeg, gate) for _, voice, _, text, path in normal_tasks)
    )
    failed_normal = []
    for (name, voice, cid, text, path), (ok, err) in zip(normal_tasks, normal_results):
        if not ok:
            failed_normal.append((name, cid, text, path, err))

    # Sibling-voice fallback for any failed normal clip
    for name, cid, text, path, err in failed_normal:
        sibling = next((n for n in voice_names if n != name and (out / n / f'{cid}.mp3').exists() and (out / n / f'{cid}.mp3').stat().st_size > MIN_BYTES), None)
        if not sibling:
            raise RuntimeError(f'[{lang_key}] Normal clip failed for all voices: {cid} ({text}): {err}')
        shutil.copy2(out / sibling / f'{cid}.mp3', path)
        fallbacks.append(f'{name}/{cid}.mp3 <- sibling {sibling} ({err})')

    # Phase 2: slow-speed clips (-25%)
    slow_tasks = []
    for name, voice in voices.items():
        for cid, text in unique_clips:
            path = out / name / f'{cid}-slow.mp3'
            if force or not (path.exists() and path.stat().st_size > MIN_BYTES):
                slow_tasks.append((name, voice, cid, text, path))

    print(f'[{lang_key}] Recording {len(slow_tasks)} slow clips across {voice_names}...')
    slow_results = await asyncio.gather(
        *(record_one(text, voice, RATES['-slow'], path, ffmpeg, gate) for _, voice, _, text, path in slow_tasks)
    )
    failed_slow = []
    for (name, voice, cid, text, path), (ok, err) in zip(slow_tasks, slow_results):
        if not ok:
            failed_slow.append((name, cid, text, path, err))

    # Fallback for any failed slow clip: ffmpeg atempo=0.75 from same voice's normal clip, else sibling slow clip
    for name, cid, text, path, err in failed_slow:
        normal_path = out / name / f'{cid}.mp3'
        cut = path.with_suffix('.cut.mp3')
        if ffmpeg and normal_path.exists() and await trim_mp3(ffmpeg, normal_path, cut, extra_filter='atempo=0.75'):
            cut.replace(path)
            fallbacks.append(f'{name}/{cid}-slow.mp3 <- ffmpeg atempo=0.75 from {name}/{cid}.mp3 ({err})')
            continue
        cut.unlink(missing_ok=True)
        sibling = next((n for n in voice_names if n != name and (out / n / f'{cid}-slow.mp3').exists() and (out / n / f'{cid}-slow.mp3').stat().st_size > MIN_BYTES), None)
        if not sibling:
            raise RuntimeError(f'[{lang_key}] Slow clip failed and fallbacks exhausted: {cid} ({text}): {err}')
        shutil.copy2(out / sibling / f'{cid}-slow.mp3', path)
        fallbacks.append(f'{name}/{cid}-slow.mp3 <- sibling {sibling} ({err})')

    if fallbacks:
        print(f'[{lang_key}] Used {len(fallbacks)} fallbacks:')
        for fb in fallbacks:
            print(f'  - {fb}')

    # Prune stale clips and verify 100% coverage
    keep = {f'{n}/{cid}{s}.mp3' for n in voice_names for cid, _ in unique_clips for s in RATES}
    for old in out.glob('*/*.mp3'):
        if f'{old.parent.name}/{old.name}' not in keep:
            old.unlink()
    for rel in sorted(keep):
        p = out / rel
        if not p.exists() or p.stat().st_size <= MIN_BYTES:
            raise RuntimeError(f'[{lang_key}] Missing or invalid clip: {p}')

    manifest = {
        'version': 1,
        'base': 'audio/',
        'voices': voices,
        'rates': {'normal': RATES[''], 'slow': RATES['-slow']},
        'files': '<base><voice>/<id>.mp3, slow: <base><voice>/<id>-slow.mp3',
        'words': words,
    }
    (out / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=1) + '\n')

    clips_map = {text: cid for cid, text in unique_clips}
    inline = {'base': 'audio/', 'voices': voice_names, 'clips': clips_map}
    tag = '<script type="application/json" id="photo-audio-clips">' + json.dumps(inline, ensure_ascii=False, separators=(',', ':')) + '</script>\n'
    marker = '<script src="data:text/javascript;base64,'
    if TAG.search(html):
        html = TAG.sub(lambda m: tag, html, count=1)
    else:
        audio = next(
            m.start()
            for m in re.finditer(re.escape(marker) + r'([^"]+)', html)
            if base64.b64decode(m.group(1)).decode('utf-8', 'ignore').startswith('// Photo Market audio:')
        )
        html = html[:audio] + tag + html[audio:]

    # Sanity check: ensure the completion ping script for this language is still intact
    expected_ping = f"lang: '{cfg['lang']}'"
    assert expected_ping in html, f'Expected completion ping ({expected_ping}) missing from {page}'
    page.write_text(html)

    size = sum(p.stat().st_size for p in out.glob('*/*.mp3'))
    print(f'[{lang_key}] DONE: {len(keep)} clips ({len(unique_clips)} unique words x {len(voice_names)} voices x 2 speeds), {size / 1e6:.2f} MB in {out}')


async def main():
    parser = argparse.ArgumentParser(description='Generate edge-tts neural audio for Thai and Greek Photo Market packs.')
    parser.add_argument('langs', nargs='*', choices=[*LANGS.keys(), 'all'], help='Languages to generate (default: thai greek)')
    parser.add_argument('--force', action='store_true', help='Re-record existing clips')
    parser.add_argument('--ffmpeg', default=shutil.which('ffmpeg'), help='Path to ffmpeg binary for silence trimming and slow fallback')
    parser.add_argument('--concurrency', type=int, default=6, help='Max concurrent edge-tts requests (default: 6)')
    args = parser.parse_args()

    targets = list(LANGS.keys()) if (not args.langs or 'all' in args.langs) else list(dict.fromkeys(args.langs))
    if not args.ffmpeg:
        print('WARNING: ffmpeg not found; clips will not be trimmed and atempo fallback will be unavailable.', file=sys.stderr)
    else:
        print(f'Using ffmpeg: {args.ffmpeg}')

    for lang_key in targets:
        await build_language(lang_key, force=args.force, ffmpeg=args.ffmpeg, concurrency=args.concurrency)


if __name__ == '__main__':
    asyncio.run(main())
