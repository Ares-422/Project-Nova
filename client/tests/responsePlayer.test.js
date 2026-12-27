import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ResponsePlayer } from '../src/core/ResponsePlayer.js';

/** Builds a ResponsePlayer with test doubles and logs all calls. */
function setup({ setupAudio } = {}) {
  const log = [];
  const endedCallbacks = [];
  const audio = {
    stop: () => log.push('audio.stop'),
    setupAudio:
      setupAudio ??
      (async (url) => {
        log.push(`audio.setup ${url}`);
        return true;
      }),
    getDuration: () => 2,
    getCurrentTime: () => 0,
    onEnded: (cb) => endedCallbacks.push(cb),
    play: async () => {
      log.push('audio.play');
      return true;
    },
  };
  const expression = {
    setExpression: (n) => log.push(`expr.set ${n}`),
    blendToExpression: (n) => log.push(`expr.blend ${n}`),
    applyManifestBlend: () => {},
    applyVokalBaseline: () => {},
  };
  const idle = { setState: (s) => log.push(`state ${s}`), movementLocked: false };
  const subtitles = {
    showSubtitle: (text) => log.push(`sub.show ${text}`),
    hide: () => log.push('sub.hide'),
  };
  const mixer = { playVRMA: async () => 1, playMixamo: async () => 1 };
  const vfx = {
    scene: { stopAll: () => log.push('scene.stopAll'), play: (id) => log.push(`scene.play ${id}`) },
    particle: { stopAll: () => log.push('particle.stopAll'), play: (id) => log.push(`particle.play ${id}`) },
    avatar: { stopAll: () => log.push('avatar.stopAll'), play: async (id) => log.push(`avatar.play ${id}`) },
  };
  let before = 0;
  const player = new ResponsePlayer({
    expressionManager: expression,
    audioManager: audio,
    idleAnimationManager: idle,
    animationMixer: mixer,
    subtitleManager: subtitles,
    onBeforeStart: () => {
      before++;
    },
    getVfxControllers: () => vfx,
  });
  return { player, log, endedCallbacks, getBefore: () => before };
}

test('plays audio, shows subtitles and sets talking', async () => {
  const { player, log, getBefore } = setup();
  await player.handleStartAnimation({
    audio_path: 'a.wav',
    audio_text: '[EMOTION:happy 1.0] Hello World',
    expression: 'happy',
  });
  assert.ok(log.includes('expr.set happy'));
  assert.ok(log.some((l) => l.startsWith('audio.setup') && l.endsWith('/a.wav')));
  assert.ok(log.includes('sub.show Hello World'), 'tags are removed from the subtitle');
  assert.ok(log.indexOf('audio.play') < log.indexOf('state talking'));
  assert.equal(getBefore(), 1);
  player.dispose();
});

test('Script events run on a timer and are cancelled on a new response', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { player, log } = setup();
  await player.handleStartAnimation({
    audio_path: 'a.wav',
    audio_text: 'x',
    script: [
      { type: 'expression', name: 'sad', at_seconds: 1 },
      { type: 'expression', name: 'angry', at_seconds: 5 },
    ],
  });
  t.mock.timers.tick(1000);
  assert.ok(log.includes('expr.blend sad'));
  assert.ok(!log.includes('expr.blend angry'));

  // New response: the old pending "angry" timer must never fire.
  await player.handleStartAnimation({ audio_path: 'b.wav', audio_text: 'y' });
  t.mock.timers.tick(10000);
  assert.ok(!log.includes('expr.blend angry'));
  player.dispose();
});

test('stale response aborts after loading (no duplicate audio)', async () => {
  let releaseFirst;
  let calls = 0;
  const { player, log } = setup({
    setupAudio: (url) => {
      calls++;
      if (calls === 1)
        return new Promise((resolve) => {
          releaseFirst = () => resolve(true);
        });
      log.push(`audio.setup ${url}`);
      return Promise.resolve(true);
    },
  });
  const first = player.handleStartAnimation({ audio_path: 'first.wav', audio_text: 'one' });
  await player.handleStartAnimation({ audio_path: 'second.wav', audio_text: 'two' });
  releaseFirst(); // the first response is now fully loaded - but superseded
  await first;
  assert.equal(log.filter((l) => l === 'audio.play').length, 1, 'only the newest response plays');
  assert.ok(log.includes('sub.show two'));
  assert.ok(!log.includes('sub.show one'));
  player.dispose();
});

test('without audio: script runs immediately, running audio is stopped', async () => {
  const { player, log } = setup();
  await player.handleStartAnimation({
    expression: 'neutral',
    script: [{ type: 'expression', name: 'happy' }],
  });
  assert.ok(log.includes('audio.stop'));
  assert.ok(log.includes('expr.blend happy'));
});

test('Audio load error resets the state to idle', async () => {
  const { player, log } = setup({
    setupAudio: async () => {
      throw new Error('404');
    },
  });
  await player.handleStartAnimation({ audio_path: 'missing.wav', audio_text: 'x' });
  assert.ok(log.includes('state idle'));
  assert.ok(!log.includes('audio.play'));
});

test('Audio end: back to idle, expression neutral, subtitles off', async () => {
  const { player, log, endedCallbacks } = setup();
  await player.handleStartAnimation({ audio_path: 'a.wav', audio_text: 'x' });
  endedCallbacks[0]();
  assert.ok(log.includes('state idle'));
  assert.ok(log.includes('expr.set neutral'));
  assert.ok(log.includes('sub.hide'));
  player.dispose();
});

test('VFX stop when audio ends and before a new response', async () => {
  const { player, log, endedCallbacks } = setup();
  await player.handleStartAnimation({
    audio_path: 'a.wav',
    audio_text: 'x',
    script: [{ type: 'vfx', name: 'hearts', system: 'particle', at_seconds: 0 }],
  });
  endedCallbacks[0]();
  assert.ok(log.includes('scene.stopAll'));
  assert.ok(log.includes('particle.stopAll'));
  assert.ok(log.includes('avatar.stopAll'));
  player.dispose();
});

test('End of a superseded response changes nothing', async () => {
  const { player, log, endedCallbacks } = setup();
  await player.handleStartAnimation({ audio_path: 'a.wav', audio_text: 'x' });
  await player.handleStartAnimation({ audio_path: 'b.wav', audio_text: 'y' });
  log.length = 0;
  endedCallbacks[0](); // old audio reports "done"
  assert.deepEqual(log, []);
  player.dispose();
});
