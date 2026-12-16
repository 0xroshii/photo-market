const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require('node:path').join(__dirname, 'audio.js'), 'utf8');

function setup() {
  const requests = [], elements = {}, timers = new Set();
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
    setTimeout(fn) { timers.add(fn); return fn; },
    clearTimeout(fn) { timers.delete(fn); }
  };
  context.window = context;
  vm.runInNewContext(source, context);
  context.PhotoAudio.voice.setLang('zh-CN', '猫');
  return {requests, synth, elements, timers, ...context.PhotoAudio};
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
