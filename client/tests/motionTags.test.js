import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ResponsePlayer } from '../src/core/ResponsePlayer.js';
import { stripTags } from '../src/utils/textTags.js';

function setup() {
  const calls = [];
  const clock = { t: 0, playing: false };
  const audio = {
    get isPlaying() {
      return clock.playing;
    },
    stop() {},
    setupAudio: async () => true,
    getDuration: () => 10,
    getCurrentTime: () => clock.t,
    onEnded: (cb) => {
      clock.ended = cb;
    },
    play: async () => {
      clock.playing = true;
      return true;
    },
  };
  const noop = () => {};
  const blocks = { setActive: (n, on) => calls.push(`${n}:${on ? 'on' : 'off'}`) };
  const player = new ResponsePlayer({
    expressionManager: {
      setExpression: noop,
      blendToExpression: noop,
      applyManifestBlend: noop,
      applyVokalBaseline: noop,
    },
    audioManager: audio,
    idleAnimationManager: { setState: noop, movementLocked: false },
    animationMixer: {},
    subtitleManager: { showSubtitle: noop, hide: noop },
    getMotionBlocks: () => blocks,
  });
  return { player, calls, clock };
}

const script = [
  { type: 'motion', name: 'eyes.roll', enabled: true, at_seconds: 1 },
  { type: 'motion', name: 'eyes.roll', enabled: false, at_seconds: 3 },
];

test('MOTION events fire only once the audio position reaches them (lip-synced)', async () => {
  const { player, calls, clock } = setup();
  await player.handleStartAnimation({ audio_path: 'a.wav', audio_text: 'x', script });
  clock.t = 0.5;
  player.update();
  assert.deepEqual(calls, []);
  clock.t = 1.0;
  player.update();
  assert.deepEqual(calls, ['eyes.roll:on']);
  clock.t = 2.9;
  player.update();
  assert.deepEqual(calls, ['eyes.roll:on']);
  clock.t = 3.2;
  player.update();
  assert.deepEqual(calls, ['eyes.roll:on', 'eyes.roll:off']);
});

test('Jumps in the audio position make up missed events in order', async () => {
  const { player, calls, clock } = setup();
  await player.handleStartAnimation({ audio_path: 'a.wav', audio_text: 'x', script });
  clock.t = 9;
  player.update();
  assert.deepEqual(calls, ['eyes.roll:on', 'eyes.roll:off']);
});

test('Audio end switches off still-active motions', async () => {
  const { player, calls, clock } = setup();
  await player.handleStartAnimation({ audio_path: 'a.wav', audio_text: 'x', script: [script[0]] });
  clock.t = 2;
  player.update();
  clock.ended();
  assert.deepEqual(calls, ['eyes.roll:on', 'eyes.roll:off']);
});

test('A new response switches off the old motions and discards their queue', async () => {
  const { player, calls, clock } = setup();
  await player.handleStartAnimation({ audio_path: 'a.wav', audio_text: 'x', script });
  clock.t = 1.5;
  player.update();
  await player.handleStartAnimation({ audio_path: 'b.wav', audio_text: 'y', script: [] });
  clock.t = 9;
  player.update();
  assert.deepEqual(calls, ['eyes.roll:on', 'eyes.roll:off']);
});

test('stripTags removes MOTION tags from the subtitle', () => {
  assert.equal(stripTags('Sure [MOTION:eyes.roll]thing[MOTION:eyes.roll].'), 'Sure thing.');
});

test('custom events start on their timer and stop endless animations at the end', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = [];
  const runner = {
    play: async (kind, name) => {
      calls.push(`play ${kind}:${name}`);
      return true;
    },
    stopOwned: () => calls.push('stopOwned'),
  };
  const noop = () => {};
  const ended = [];
  const player = new ResponsePlayer({
    expressionManager: {
      setExpression: noop,
      blendToExpression: noop,
      applyManifestBlend: noop,
      applyVokalBaseline: noop,
    },
    audioManager: {
      stop: noop,
      setupAudio: async () => true,
      getDuration: () => 10,
      getCurrentTime: () => 0,
      onEnded: (cb) => ended.push(cb),
      play: async () => true,
      isPlaying: true,
    },
    idleAnimationManager: { setState: noop, movementLocked: false },
    animationMixer: {},
    subtitleManager: { showSubtitle: noop, hide: noop },
    getCustomAnimations: () => runner,
  });

  await player.handleStartAnimation({
    audio_path: 'a.wav',
    audio_text: 'x',
    script: [{ type: 'custom', kind: 'sequence', name: 'Look, shock, shy', at_seconds: 2 }],
  });
  assert.deepEqual(calls, ['stopOwned'], 'a new response first stops a previous endless animation');
  t.mock.timers.tick(1999);
  assert.ok(!calls.includes('play sequence:Look, shock, shy'));
  t.mock.timers.tick(1);
  assert.ok(calls.includes('play sequence:Look, shock, shy'));

  ended[0]();
  assert.equal(calls.at(-1), 'stopOwned');
  player.dispose();
});
