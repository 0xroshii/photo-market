// Photo Market audio: procedural Web Audio effects (work offline and muted-voice) plus the pack's native voice
// through speechSynthesis. Nothing here knows any word: the view passes the pack's ttsText and ttsLang.
// A page may also carry <script type="application/json" id="photo-audio-clips"> listing recorded clips
// ({ base, voices, clips: { ttsText: file } }). Those play first; a missing or failed clip uses speechSynthesis.
(() => {
  let ctx = null, master = null;
  const opts = { sfx: true, voice: true, slow: false };

  function ac() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try { ctx = new AC(); } catch { return null; }
      master = ctx.createGain();
      master.gain.value = 0.55;
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended' || ctx.state === 'interrupted') ctx.resume().catch(() => {});
    return ctx;
  }
  function tone(freq, start, dur, { type = 'sine', gain = 0.3, slide = 0 } = {}) {
    if (!opts.sfx) return;
    const c = ac(); if (!c) return;
    const t0 = c.currentTime + start;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t0);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(master); o.start(t0); o.stop(t0 + dur + 0.02);
  }
  function noise(start, dur, { gain = 0.35, freq = 3000, q = 0.8 } = {}) {
    if (!opts.sfx) return;
    const c = ac(); if (!c) return;
    const t0 = c.currentTime + start;
    const len = Math.ceil(c.sampleRate * dur);
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = c.createBufferSource(); src.buffer = buf;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain(); g.gain.value = gain;
    src.connect(f); f.connect(g); g.connect(master); src.start(t0);
  }

  const sfx = {
    unlock() { if (opts.sfx) ac(); },
    shutter() { noise(0, 0.035, { gain: 0.5, freq: 4200 }); noise(0.06, 0.05, { gain: 0.35, freq: 2400 }); tone(1800, 0, 0.03, { type: 'square', gain: 0.05 }); },
    chime(combo = 1) {
      const base = 660 * Math.pow(2, Math.min(combo, 12) / 24);
      tone(base, 0.05, 0.18, { gain: 0.22 }); tone(base * 1.5, 0.12, 0.26, { gain: 0.18 });
      if (combo >= 5) tone(base * 2, 0.2, 0.3, { gain: 0.12, type: 'triangle' });
    },
    buzz() { tone(150, 0, 0.22, { type: 'square', gain: 0.08, slide: -40 }); tone(110, 0.05, 0.2, { type: 'sawtooth', gain: 0.04 }); },
    walkout() { tone(440, 0, 0.18, { type: 'triangle', gain: 0.15, slide: -120 }); tone(300, 0.18, 0.3, { type: 'triangle', gain: 0.13, slide: -110 }); },
    tick() { tone(1250, 0, 0.03, { type: 'square', gain: 0.03 }); },
    slide() { noise(0, 0.12, { gain: 0.08, freq: 900, q: 0.5 }); },
    win() { [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.11, 0.35, { gain: 0.18, type: 'triangle' })); },
    lose() { [392, 330, 262].forEach((f, i) => tone(f, i * 0.16, 0.4, { gain: 0.14, type: 'triangle' })); },
  };

  // Speech is independent of the Web Audio context used for camera sounds.
  const synth = window.speechSynthesis;
  let lang, sample, active, watchdog;
  const note = document.getElementById('voiceNote');
  const test = document.getElementById('testVoice');
  const result = document.getElementById('voiceResult');

  function pickVoice() {
    let voices;
    try { voices = synth?.getVoices() || []; } catch { return null; }
    const target = lang.toLowerCase().replace(/_/g, '-');
    const base = target.split('-')[0];
    const tag = v => v.lang.toLowerCase().replace(/_/g, '-');
    const candidates = voices.filter(v => v.lang && tag(v).split('-')[0] === base);
    const exact = candidates.filter(v => tag(v) === target);
    const list = exact.length ? exact : candidates;
    return list.find(v => v.localService && /premium|enhanced|natural|tingting/i.test(v.name))
      || list.find(v => v.localService) || list[0];
  }

  // Recorded clips: alternate the speakers word by word, and keep the same speaker when a word is replayed.
  const pack = (() => {
    try {
      const el = document.getElementById('photo-audio-clips'), data = el && el.textContent ? JSON.parse(el.textContent) : null;
      return data && data.clips && Array.isArray(data.voices) && data.voices.length ? data : null;
    } catch { return null; }
  })();
  const player = pack && typeof window.Audio === 'function' ? new window.Audio() : null;
  let take = 0, turn = -1, last = '';
  if (player) player.preload = 'auto';
  function clipFor(text, slow) {
    const file = player && pack.clips[text];
    if (!file) return '';
    if (text !== last) turn = (turn + 1) % pack.voices.length;
    return (pack.base || 'audio/') + pack.voices[turn] + '/' + file + (slow ? '-slow' : '') + '.mp3';
  }

  function updateNote() {
    if (!lang) return;
    const chosen = pickVoice();
    test.disabled = !opts.voice || !sample;
    if (!opts.voice) note.textContent = 'Turn on Native voice to hear words.';
    else if (player) note.textContent = 'Recorded voices play first. Device voice for fallback: ' + (chosen ? chosen.name : 'none listed yet') + '.';
    else if (!synth || !window.SpeechSynthesisUtterance) note.textContent = 'Speech is unavailable in this browser.';
    else note.textContent = chosen ? 'Voice: ' + chosen.name : 'No matching voice listed yet. Try the voice test or install a voice for ' + lang + ' on this device.';
  }
  synth?.addEventListener?.('voiceschanged', updateNote);

  function stop() {
    clearTimeout(watchdog);
    active = null;
    take++;
    if (player) try { player.pause(); } catch { /* Nothing is playing. */ }
    try {
      if (synth?.speaking || synth?.pending) synth.cancel();
    } catch { /* The speech service may be unavailable. */ }
  }

  function report(message, isTest) {
    if (isTest) {
      result.textContent = message;
      return;
    }
    const toast = document.getElementById('toast');
    toast.textContent = message;
    toast.hidden = false;
    setTimeout(() => { if (toast.textContent === message) toast.hidden = true; }, 3500);
  }

  // Play the recorded clip from the tap handler, so mobile browsers allow it. Fall back to speech on any failure.
  function play(text, slow) {
    const src = clipFor(text, slow);
    last = text;
    if (!src) return false;
    stop();
    const id = take, fall = () => { if (id === take) speech(text, false, slow); };
    player.onerror = fall;
    try {
      player.src = src;
      const started = player.play();
      if (started && started.catch) started.catch(e => { if (!e || e.name !== 'AbortError') fall(); });
    } catch { fall(); }
    return true;
  }

  // slow: true or false overrides the Slow audio setting for this word.
  function say(text, isTest = false, slow = null) {
    if (!opts.voice || !text) return;
    const slowly = slow === null ? opts.slow : slow;
    if (!isTest && play(text, slowly)) return;
    last = text;
    speech(text, isTest, slowly);
  }

  function speech(text, isTest, slowly) {
    const unavailable = 'Speech unavailable. Try Test voice in Settings.';
    if (!synth || !window.SpeechSynthesisUtterance) {
      report('Speech is unavailable in this browser.', isTest);
      return;
    }
    stop();
    try {
      // Request media playback for spoken lessons on browsers exposing Audio Session.
      if (navigator.audioSession && navigator.audioSession.type === 'auto') navigator.audioSession.type = 'playback';
    } catch { /* Optional API. */ }

    function speak(selected) {
      const utterance = new SpeechSynthesisUtterance(text);
      active = utterance;
      utterance.lang = lang;
      if (selected) utterance.voice = selected;
      utterance.rate = slowly ? 0.6 : 0.85;
      let started = false;
      utterance.onstart = () => {
        if (active !== utterance) return;
        started = true;
        clearTimeout(watchdog);
        if (isTest) result.textContent = 'Playing the sample…';
      };
      utterance.onend = () => {
        if (active !== utterance) return;
        clearTimeout(watchdog);
        active = null;
        if (isTest) result.textContent = 'Still silent? Check media volume, Silent Mode and Bluetooth output.';
      };
      function failed() {
        if (active !== utterance) return;
        stop();
        // Some devices list a voice that cannot actually be loaded.
        if (selected && !started) speak(null);
        else report(isTest ? 'Could not start speech. Check the installed voices for ' + lang + ' and try again.' : unavailable, isTest);
      }
      utterance.onerror = failed;
      watchdog = setTimeout(failed, 3000);
      try {
        if (synth.paused) synth.resume();
        synth.speak(utterance);
      } catch { failed(); }
    }

    // Keep the first speak() in the tap handler even when the voice list is empty.
    speak(pickVoice());
  }

  test.addEventListener('click', () => {
    updateNote();
    result.textContent = 'Starting voice…';
    say(sample, true);
  });
  document.getElementById('settingsDone').addEventListener('click', stop);
  // Optional slow-replay buttons: replay the last word heard at slow speed.
  const replaySlow = () => { if (last) say(last, false, true); };
  for (const id of ['slowBtn', 'fixSlow']) document.getElementById(id)?.addEventListener?.('click', replaySlow);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  const voice = {
    setLang(language, example) { lang = language; sample = example; },
    refresh() {
      result.textContent = '';
      if (!opts.voice) stop();
      updateNote();
    },
    say, stop, replaySlow,
    get clips() { return !!player; }
  };

  window.PhotoAudio = { sfx, voice, opts };
})();
