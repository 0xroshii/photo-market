const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require('node:path').join(__dirname, 'audio.js'), 'utf8');

function setup(clips) {
  const requests = [], elements = {}, timers = new Set(), players = [];
  if (clips) elements['photo-audio-clips'] = {textContent: JSON.stringify(clips)};
  const synth = {
    voices: [],
    getVoices() { return this.voices; },
    speak(request) { requests.push(request); },
    resume() { this.paused = false; },
    cancel() { this.speaking = false; }
  };
  const document = {
    addEventListener() {},
    getElementById(id) {
      return elements[id] ||= {addEventListener(type, fn) { this[type] = fn; }};
    }
  };
  const context = {
    document, speechSynthesis: synth,
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    navigator: {audioSession: {type: 'auto'}},
    Audio: class { constructor() { players.push(this); this.played = []; this.paused = 0; } play() { this.played.push(this.src); return this.next || Promise.resolve(); } pause() { this.paused++; } },
    setTimeout(fn) { timers.add(fn); return fn; },
    clearTimeout(fn) { timers.delete(fn); }
  };
  context.window = context;
  vm.runInNewContext(source, context);
  context.PhotoAudio.voice.setLang('zh-CN', '猫');
  return {requests, synth, elements, timers, players, ...context.PhotoAudio};
}

test('requests speech synchronously even with a paused service and unloaded voices', () => {
  const {synth, requests, elements} = setup();
  synth.paused = true;
  elements.testVoice.click();
  assert.equal(synth.paused, false);
  assert.equal(requests[0].text, '猫');
  assert.equal(requests[0].lang, 'zh-CN');
  assert.equal(requests[0].voice, undefined);
});

test('refreshes late voices, honors slow playback and falls back once by language', () => {
  const {voice, synth, requests, opts} = setup();
  voice.refresh();
  synth.voices = [{lang:'en-US'}, {lang:'zh-TW'}, {lang:'zh_CN'}];
  opts.slow = true;
  voice.say('猫');
  assert.equal(requests[0].voice.lang, 'zh_CN');
  requests[0].onerror();
  assert.equal(requests[1].voice, undefined);
  assert.equal(requests[1].lang, 'zh-CN');
  assert.equal(requests[1].rate, 0.6);
  requests[1].onerror();
  assert.equal(requests.length, 2);
});

test('ignores stale errors and avoids retries after playback starts or voice is muted', () => {
  const {voice, synth, requests, timers, opts, elements} = setup();
  synth.voices = [{lang:'zh-CN'}];
  voice.say('猫');
  voice.say('狗');
  requests[0].onerror();
  requests[1].onstart();
  assert.equal(timers.size, 0);
  opts.voice = false;
  voice.refresh();
  voice.say('猫');
  assert.equal(elements.testVoice.disabled, true);
  assert.equal(requests.length, 2);
});

test('reports a silent start failure instead of leaving the test pending', () => {
  const {elements, timers} = setup();
  elements.testVoice.click();
  [...timers][0]();
  assert.match(elements.voiceResult.textContent, /Could not start speech/);
});

const CLIPS = {base: 'audio/', voices: ['xiaoxiao', 'yunxi'], clips: {'猫': 'cat', '狗': 'dog'}};

test('pages without a clip list never create an audio player', () => {
  const {players, voice, requests} = setup();
  voice.say('猫');
  assert.equal(players.length, 0);
  assert.equal(voice.clips, false);
  assert.equal(requests[0].text, '猫');
});

test('plays recorded clips first, alternating speakers by word and honoring slow audio', () => {
  const {players, voice, requests, opts, elements} = setup(CLIPS);
  const [p] = players;
  assert.equal(voice.clips, true);
  voice.say('猫');
  voice.say('猫');
  voice.say('狗');
  opts.slow = true;
  voice.say('狗');
  assert.deepEqual(p.played, ['audio/xiaoxiao/cat.mp3', 'audio/xiaoxiao/cat.mp3', 'audio/yunxi/dog.mp3', 'audio/yunxi/dog-slow.mp3']);
  opts.slow = false;
  elements.slowBtn.click();
  elements.fixSlow.click();
  assert.equal(p.played.at(-1), 'audio/yunxi/dog-slow.mp3');
  assert.equal(p.played.length, 6);
  assert.equal(requests.length, 0);
});

test('falls back to speech when a clip is missing, fails to load or is blocked', async () => {
  const {players, voice, requests, opts} = setup(CLIPS);
  const [p] = players;
  voice.say('鸟');
  assert.equal(requests.at(-1).text, '鸟');
  voice.say('猫');
  p.onerror();
  assert.equal(requests.at(-1).text, '猫');
  assert.equal(requests.at(-1).rate, 0.85);
  p.next = Promise.reject(Object.assign(new Error('blocked'), {name: 'NotAllowedError'}));
  voice.say('狗', false, true);
  await new Promise(r => setImmediate(r));
  assert.equal(requests.at(-1).text, '狗');
  assert.equal(requests.at(-1).rate, 0.6);
  const before = requests.length;
  p.next = undefined;
  voice.say('猫');
  const stale = p.onerror;
  voice.say('狗');
  stale();
  p.onerror();
  assert.equal(requests.length, before + 1);
  opts.voice = false;
  voice.say('猫');
  assert.equal(p.played.length, 4);
});

test('the settings voice test still checks the device voice', () => {
  const {players, requests, elements} = setup(CLIPS);
  elements.testVoice.click();
  assert.equal(players[0].played.length, 0);
  assert.equal(requests[0].text, '猫');
});
