import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import {
  ease,
  parseChannel,
  normalizeClip,
  sampleKeys,
  sampleClip,
  setKey,
  removeKey,
  addBlink,
  activeBlocksAt,
  vfxEventsBetween,
  tailEnvelope,
  createEmptyClip,
} from '../src/core/AnimationTimeline.js';
import { TimelinePlayer } from '../src/core/TimelinePlayer.js';
import { parseJsonDirectoryListing, TimelineStore } from '../src/managers/TimelineStore.js';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} !~ ${b}`);
const BUNDLED_FOLDERS = {
  clips: 'http://animations.test/clips/',
  sequences: 'http://animations.test/sequences/',
};

async function readBundledFiles(kind) {
  const folder = new URL(`../src/animations_custom/${kind}/`, import.meta.url);
  const directory = fileURLToPath(folder);
  const files = (await readdir(directory)).filter((file) => file.endsWith('.json'));
  return new Map(
    await Promise.all(
      files.map(async (file) => [file, JSON.parse(await readFile(join(directory, file), 'utf8'))]),
    ),
  );
}

const bundledFiles = {
  clips: await readBundledFiles('clips'),
  sequences: await readBundledFiles('sequences'),
};
const bundledClips = [...bundledFiles.clips.values()].map(normalizeClip);
const bundledSequences = [...bundledFiles.sequences.values()];

function bundledFetch(url) {
  const request = new URL(url);
  const kind = request.pathname.includes('/clips/') ? 'clips' : 'sequences';
  const base = new URL(BUNDLED_FOLDERS[kind]);
  if (request.href === base.href) {
    const listing = [...bundledFiles[kind].keys()]
      .map((file) => `<a href="${encodeURIComponent(file)}">${file}</a>`)
      .join('');
    return Promise.resolve({ ok: true, text: async () => listing });
  }
  const file = basename(request.pathname);
  const data = bundledFiles[kind].get(file);
  return Promise.resolve(
    data ? { ok: true, json: async () => structuredClone(data) } : { ok: false, status: 404 },
  );
}

function createStore(options = {}) {
  return new TimelineStore({
    ...options,
    assetFetch: options.assetFetch ?? bundledFetch,
    assetFolders: BUNDLED_FOLDERS,
  });
}

// The player clamps dt to 0.1 s per frame (tab-switch safety), so tests advance in small steps.
function run(player, seconds, step = 0.05) {
  const n = Math.round(seconds / step);
  for (let i = 0; i < n; i++) player.update(step);
}

function fakeRig() {
  const calls = {
    bones: new Map(),
    expr: new Map(),
    eyelid: {},
    look: null,
    blocks: new Map(),
    vfx: [],
    morph: new Map(),
  };
  const motionBlocks = {
    setBoneRotation: (b, a, v) => {
      if (b === 'unknownBone') throw new RangeError('unsupported');
      calls.bones.set(`${b}.${a}`, v);
    },
    setEyelidOpenness: (side, v) => {
      calls.eyelid[side] = v;
    },
    resetEyelidControls: () => {
      calls.eyelid = { reset: true };
    },
    setLookDirection: (x, y, w) => {
      calls.look = { x, y, w };
    },
    setActive: (n, on) => calls.blocks.set(n, on),
  };
  const expressions = { setExpression: (n, v) => calls.expr.set(n, v) };
  const vrm = { setCustomMorphValue: (n, v) => calls.morph.set(n, v) };
  const mk = (kind) => ({
    play: (id) => calls.vfx.push(`${kind}:play:${id}`),
    stop: (id) => calls.vfx.push(`${kind}:stop:${id}`),
  });
  const player = new TimelinePlayer({
    motionBlocks,
    expressions,
    vrm,
    sceneVFX: mk('scene'),
    particleVFX: mk('particle'),
    avatarVFX: mk('avatar'),
  });
  return { player, calls };
}

test('easing endpoints and shapes', () => {
  for (const name of ['linear', 'easeIn', 'easeOut', 'easeInOut', 'smooth', 'overshoot']) {
    near(ease(name, 0), 0);
    near(ease(name, 1), 1);
  }
  assert.equal(ease('hold', 0.99), 0);
  assert.equal(ease('hold', 1), 1);
  assert.ok(ease('overshoot', 0.8) > 1, 'overshoot goes past 1');
  assert.equal(ease('nonsense', 0.5), 0.5, 'unknown ease = linear');
});

test('parseChannel accepts known channels and rejects junk', () => {
  assert.equal(parseChannel('bone.head.y').type, 'bone');
  assert.equal(parseChannel('eyelid.left').def, 1);
  assert.equal(parseChannel('pupil.x').min, -1);
  assert.equal(parseChannel('mouth.oh').type, 'mouth');
  assert.equal(parseChannel('emotion.happy').type, 'emotion');
  assert.equal(parseChannel('morph.Fcl_BRW_Angry').type, 'morph');
  assert.equal(parseChannel('bone.leftHand.z').type, 'bone');
  assert.equal(parseChannel('bone.rightIndexProximal.x').type, 'bone');
  for (const bad of ['bone.head', 'bone.head.w', 'mouth.zz', 'eyelid.up', '__proto__', '', null, 5]) {
    assert.equal(parseChannel(bad), null, String(bad));
  }
});

test('sampleKeys interpolates, clamps outside and honours per-key ease', () => {
  const keys = [
    { t: 1, v: 10 },
    { t: 3, v: 30, ease: 'hold' },
    { t: 4, v: 0 },
  ];
  assert.equal(sampleKeys(keys, 0), 10);
  assert.equal(sampleKeys(keys, 5), 0);
  near(sampleKeys(keys, 2), 20); // linear segment
  assert.equal(sampleKeys(keys, 3.5), 30); // hold segment keeps 30 until t=4
  assert.equal(sampleKeys([], 1, 7), 7);
});

test('normalizeClip sanitises hostile / broken input', () => {
  const clip = normalizeClip({
    name: '  x'.repeat(100),
    duration: 9999,
    blendIn: -4,
    channels: {
      'bone.head.y': [{ t: 5, v: 999 }, { t: -2, v: -999 }, { t: 'a', v: 1 }, null, { t: 5, v: 3 }],
      'evil.channel': [{ t: 0, v: 1 }],
      __proto__: [{ t: 0, v: 1 }],
      'eyelid.both': 'not an array',
    },
    blocks: [
      { name: 'head.nod', start: 2, end: 1 },
      { name: '<script>', start: 0, end: 1 },
      { name: 'eyes.blink', start: 0.5, end: 1.5 },
    ],
    vfx: [
      { kind: 'nope', id: 'x', time: 1 },
      { kind: 'scene', id: 'focus', time: 1, stopAt: 0.5 },
      { kind: 'particle', id: 'p', time: 2, stopAt: 3 },
    ],
  });
  assert.equal(clip.duration, 600);
  assert.equal(clip.blendIn, 0);
  assert.ok(clip.name.length <= 60);
  assert.deepEqual(Object.keys(clip.channels), ['bone.head.y']);
  const keys = clip.channels['bone.head.y'];
  assert.deepEqual(
    keys.map((k) => k.t),
    [0, 5],
  );
  assert.equal(keys[0].v, -180);
  assert.equal(keys[1].v, 3, 'later duplicate key wins');
  assert.deepEqual(
    clip.blocks.map((b) => b.name),
    ['eyes.blink'],
  );
  assert.equal(clip.vfx.length, 2);
  assert.equal(clip.vfx[0].stopAt, undefined, 'stopAt before start is dropped');
  assert.equal(clip.vfx[1].stopAt, 3);
  assert.deepEqual(normalizeClip(null).channels, {});
});

test('setKey / removeKey / addBlink edit clips consistently', () => {
  const clip = createEmptyClip('t');
  setKey(clip, 'pupil.x', 1, 0.5, 'easeOut');
  setKey(clip, 'pupil.x', 1, 5); // same time -> replaced + clamped to 1
  assert.equal(clip.channels['pupil.x'].length, 1);
  assert.equal(clip.channels['pupil.x'][0].v, 1);
  assert.equal(clip.channels['pupil.x'][0].ease, 'easeOut');
  removeKey(clip, 'pupil.x', 0);
  assert.equal(clip.channels['pupil.x'], undefined);
  assert.throws(() => setKey(clip, 'bad.channel', 0, 0), RangeError);

  addBlink(clip, 1);
  const lid = clip.channels['eyelid.both'];
  assert.equal(sampleKeys(lid, 0.5), 1);
  assert.equal(sampleKeys(lid, 1.0), 0, 'closed at the blink centre');
  assert.equal(sampleKeys(lid, 1.5), 1);
});

test('blocks and vfx events are time-windowed', () => {
  const clip = normalizeClip({
    duration: 5,
    blocks: [{ name: 'head.nod', start: 1, end: 2 }],
    vfx: [
      { kind: 'scene', id: 'a', time: 0 },
      { kind: 'particle', id: 'b', time: 2, stopAt: 3 },
    ],
  });
  assert.equal(activeBlocksAt(clip, 0.9).size, 0);
  assert.ok(activeBlocksAt(clip, 1.5).has('head.nod'));
  assert.equal(activeBlocksAt(clip, 2).size, 0);

  assert.deepEqual(
    vfxEventsBetween(clip, -1, 0.1).map((e) => e.event.id),
    ['a'],
    't=0 fires at start',
  );
  assert.deepEqual(
    vfxEventsBetween(clip, 0, 2).map((e) => `${e.action}:${e.event.id}`),
    ['play:b'],
  );
  assert.deepEqual(
    vfxEventsBetween(clip, 2, 3).map((e) => `${e.action}:${e.event.id}`),
    ['stop:b'],
  );
});

test('tail envelope fades non-looping clips only', () => {
  const clip = normalizeClip({ duration: 4, blendOut: 1 });
  assert.equal(tailEnvelope(clip, 2), 1);
  assert.equal(tailEnvelope(clip, 4), 0);
  assert.ok(tailEnvelope(clip, 3.5) > 0 && tailEnvelope(clip, 3.5) < 1);
  assert.equal(tailEnvelope({ ...clip, loop: true }, 4), 1);
});

test('player drives bones, emotion, mouth, eyelids, pupil, morph, blocks and vfx', () => {
  const { player, calls } = fakeRig();
  const clip = normalizeClip({
    duration: 2,
    blendIn: 0,
    blendOut: 0,
    channels: {
      'bone.head.y': [
        { t: 0, v: 0 },
        { t: 2, v: 20 },
      ],
      'emotion.happy': [
        { t: 0, v: 0 },
        { t: 2, v: 1 },
      ],
      'mouth.oh': [{ t: 0, v: 0.5 }],
      'eyelid.both': [{ t: 0, v: 0 }],
      'pupil.x': [{ t: 0, v: 0.5 }],
      'pupil.y': [{ t: 0, v: -0.5 }],
      'morph.Fcl_BRW_Angry': [{ t: 0, v: 0.3 }],
      'bone.unknownBone.x': [{ t: 0, v: 5 }],
    },
    blocks: [{ name: 'head.nod', start: 0, end: 1.2 }],
    vfx: [{ kind: 'particle', id: 'sparkle', time: 0.5, stopAt: 1.5 }],
  });
  player.play(clip, { transition: 0 });
  run(player, 1);
  near(calls.bones.get('head.y'), 10);
  near(calls.expr.get('happy'), 0.5);
  assert.equal(calls.expr.get('oh'), 0.5);
  assert.equal(calls.eyelid.both, 0);
  assert.deepEqual({ x: calls.look.x, y: calls.look.y, w: calls.look.w }, { x: 0.5, y: -0.5, w: 1 });
  assert.equal(calls.morph.get('Fcl_BRW_Angry'), 0.3);
  assert.equal(calls.blocks.get('head.nod'), true);
  assert.ok(calls.vfx.includes('particle:play:sparkle'), 'vfx started at 0.5 s (we are at 1.0 s)');
  assert.ok(!calls.vfx.includes('particle:stop:sparkle'), 'stopAt 1.5 s not reached yet');
  run(player, 0.3); // crosses 1.2 -> block switches off
  assert.equal(calls.blocks.get('head.nod'), false);
  run(player, 0.3); // crosses 1.5 -> effect stops
  assert.ok(calls.vfx.includes('particle:stop:sparkle'), 'stopAt fires');
});

test('player releases everything once the clip is over and stop() fades out', () => {
  const { player, calls } = fakeRig();
  const clip = normalizeClip({
    duration: 1,
    blendIn: 0,
    blendOut: 0.2,
    channels: {
      'bone.head.y': [{ t: 0, v: 30 }],
      'eyelid.both': [{ t: 0, v: 0 }],
      'pupil.x': [{ t: 0, v: 1 }],
      'emotion.sad': [{ t: 0, v: 1 }],
    },
  });
  player.play(clip, { transition: 0 });
  run(player, 0.5);
  assert.equal(calls.bones.get('head.y'), 30);
  run(player, 2);
  assert.equal(player.isPlaying, false);
  assert.equal(calls.bones.get('head.y'), 0, 'bone released to 0');
  assert.equal(calls.expr.get('sad'), 0);
  assert.equal(calls.eyelid.reset, true, 'eyelid control released');
  assert.equal(calls.look.w, 0, 'pupil control released');

  // stop() with fade
  player.play(clip.loop ? clip : normalizeClip({ ...clip, loop: true }), { transition: 0 });
  run(player, 0.2);
  player.stop({ fade: 0.3 });
  run(player, 1);
  assert.equal(player.layers.length, 0);
  assert.equal(calls.bones.get('head.y'), 0);
});

test('cross-fade between two clips blends channels and fades channels only one clip uses', () => {
  const { player, calls } = fakeRig();
  const a = normalizeClip({
    duration: 10,
    loop: true,
    blendIn: 0,
    channels: { 'bone.head.y': [{ t: 0, v: 40 }], 'emotion.sad': [{ t: 0, v: 1 }] },
  });
  const b = normalizeClip({
    duration: 10,
    loop: true,
    blendIn: 1,
    channels: { 'bone.head.y': [{ t: 0, v: 0 }] },
  });
  player.play(a, { transition: 0 });
  run(player, 0.1);
  assert.equal(calls.bones.get('head.y'), 40);
  player.play(b, { transition: 1 });
  run(player, 0.5);
  const mid = calls.bones.get('head.y');
  assert.ok(mid > 5 && mid < 35, `mid-transition value ${mid}`);
  assert.ok(calls.expr.get('sad') < 1 && calls.expr.get('sad') > 0, 'sad fades out, not snapped');
  run(player, 1.5);
  near(calls.bones.get('head.y'), 0, 1e-3);
  assert.equal(calls.expr.get('sad'), 0);
});

test('sequence chains clips with overlap', () => {
  const { player, calls } = fakeRig();
  const a = normalizeClip({
    name: 'A',
    duration: 1,
    blendOut: 0.2,
    blendIn: 0,
    channels: { 'bone.head.y': [{ t: 0, v: 10 }] },
  });
  const b = normalizeClip({
    name: 'B',
    duration: 1,
    blendOut: 0.2,
    blendIn: 0,
    channels: { 'bone.head.x': [{ t: 0, v: 20 }] },
  });
  player.playSequence([
    { clip: a, transition: 0 },
    { clip: b, transition: 0.3 },
  ]);
  run(player, 0.5);
  assert.equal(calls.bones.get('head.y'), 10);
  assert.equal(calls.bones.has('head.x'), false);
  run(player, 0.4); // t=0.9 -> past the start of the 0.3 s overlap window -> B started
  assert.ok(calls.bones.get('head.x') > 0, 'B is running');
  run(player, 2);
  assert.equal(player.isPlaying, false);
  assert.equal(calls.bones.get('head.x'), 0);
});

test('looping clips wrap and re-fire vfx each cycle', () => {
  const { player, calls } = fakeRig();
  const clip = normalizeClip({
    duration: 1,
    loop: true,
    blendIn: 0,
    vfx: [{ kind: 'scene', id: 'pulse', time: 0.2 }],
    channels: { 'bone.head.y': [{ t: 0, v: 1 }] },
  });
  player.play(clip, { transition: 0 });
  run(player, 2.5);
  const plays = calls.vfx.filter((c) => c === 'scene:play:pulse').length;
  assert.ok(plays >= 2, `fired ${plays}x`);
  assert.ok(player.time < 1);
});

test('seek applies a frame without firing vfx', () => {
  const { player, calls } = fakeRig();
  const clip = normalizeClip({
    duration: 4,
    blendIn: 0,
    vfx: [{ kind: 'scene', id: 'x', time: 1 }],
    channels: {
      'bone.head.y': [
        { t: 0, v: 0 },
        { t: 4, v: 40 },
      ],
    },
  });
  player.play(clip, { transition: 0 });
  player.pause();
  player.seek(3);
  near(calls.bones.get('head.y'), 30);
  assert.equal(calls.vfx.length, 0);
});

test('individual animation files are valid and non-trivial', () => {
  assert.ok(bundledClips.length >= 4);
  for (const clip of bundledClips) {
    assert.ok(Object.keys(clip.channels).length > 0, clip.name);
    for (const [name, keys] of Object.entries(clip.channels)) {
      assert.ok(parseChannel(name), `${clip.name}: ${name}`);
      for (const k of keys) assert.ok(k.t >= 0 && k.t <= clip.duration, `${clip.name}: ${name}@${k.t}`);
    }
    // sampling every channel at several points must give finite numbers
    for (let t = 0; t <= clip.duration; t += clip.duration / 7) {
      for (const v of sampleClip(clip, t).values()) assert.ok(Number.isFinite(v));
    }
  }
  const shy = bundledClips.find((c) => c.name === 'Shy glance away');
  assert.ok(sampleKeys(shy.channels['eyelid.both'], 2) < 0.8);
  assert.ok(sampleKeys(shy.channels['pupil.x'], 2) > 0.5);
});

test('individual JSON directory listing only returns safe JSON files', () => {
  assert.deepEqual(
    parseJsonDirectoryListing(
      '<a href="gilberta.json">Gilberta</a><a href="../escape.json">bad</a><a href="image.png">image</a>',
      BUNDLED_FOLDERS.clips,
    ),
    ['gilberta.json'],
  );
});

function fakeServer({ online = true } = {}) {
  const files = { clips: new Map(), sequences: new Map() };
  const calls = [];
  const client = {
    list: async (kind) => {
      if (!online) throw new Error('Animation server unreachable');
      return {
        items: [...files[kind]].map(([id, data]) => ({ id, data })),
        errors: files.bad && kind === 'clips' ? [{ file: 'bad.json', error: 'x' }] : [],
      };
    },
    save: async (kind, id, data) => {
      if (!online) throw new Error('offline');
      calls.push(`save:${kind}:${id}`);
      files[kind].set(id, JSON.parse(JSON.stringify(data)));
      return { id };
    },
    remove: async (kind, id) => {
      calls.push(`remove:${kind}:${id}`);
      files[kind].delete(id);
      return { deleted: id };
    },
  };
  return { client, files, calls };
}
const memStorage = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), m };
};

test('Gilberta JSON file is available offline and a server file overrides it', async () => {
  const { client, files } = fakeServer();
  const name = 'Gilberta-inspired gentle idle (loop)';

  const withoutClip = await createStore({ storage: memStorage(), client }).sync();
  assert.equal(withoutClip.sourceOf(name), 'bundled');
  assert.equal(withoutClip.getClip(name).loop, true);
  assert.ok(withoutClip.getClip(name).channels['bone.rightHand.z']);
  assert.deepEqual(withoutClip.loadErrors, []);

  files.clips.set('gilberta', {
    name,
    duration: 8,
    loop: true,
    channels: {
      'bone.leftHand.z': [
        { t: 0, v: 0 },
        { t: 8, v: 1 },
      ],
      'bone.rightHand.z': [
        { t: 0, v: 0 },
        { t: 8, v: -1 },
      ],
      'eyelid.both': [{ t: 0, v: 1 }],
      'emotion.happy': [{ t: 0, v: 0.5 }],
      'mouth.aa': [{ t: 0, v: 0 }],
      'mouth.ih': [{ t: 0, v: 0 }],
      'mouth.ou': [{ t: 0, v: 0 }],
    },
  });
  const withClip = await createStore({ storage: memStorage(), client }).sync();
  assert.equal(withClip.sourceOf(name), 'file');
  assert.equal(withClip.getClip(name).duration, 8);
});

test('store without animation server: bundled JSON files are read-only and edits persist in the browser', async () => {
  const storage = memStorage();
  const store = await createStore({ storage, client: null }).sync();
  assert.equal(store.online, false);
  await assert.rejects(store.saveClip({ name: 'Smug smile', duration: 2 }), /bundled JSON file/);
  await assert.rejects(store.deleteClip('Smug smile'), /Bundled JSON files/);
  const r = await store.saveClip({ name: 'Mine', duration: 2, channels: { 'pupil.x': [{ t: 0, v: 1 }] } });
  assert.equal(r.source, 'local');
  await store.saveSequence({ name: 'S', steps: [{ clip: 'Mine', transition: 0.2 }] });

  const again = await createStore({ storage, client: null }).sync();
  assert.ok(again.getClip('Mine'));
  assert.ok(again.getSequence('S'));
  assert.equal(again.uniqueName('Mine'), 'Mine copy');
  assert.equal(again.sourceOf('Mine'), 'local');

  const broken = await createStore({
    storage: {
      getItem: () => '{not json',
      setItem: () => {
        throw new Error('quota');
      },
    },
  }).sync();
  assert.ok(broken.listClips().length >= 4, 'corrupt storage falls back to bundled JSON files');
  const saved = await broken.saveClip({ name: 'X', duration: 1 });
  assert.equal(saved.persisted, false);
});

test('store with server: individual JSON files are overridden and restored around server files', async () => {
  const { client, files, calls } = fakeServer();
  files.clips.set('smug', { name: 'Smug smile', duration: 9, channels: { 'pupil.x': [{ t: 0, v: 1 }] } });
  files.clips.set('other', { name: 'Other', duration: 2 });
  files.bad = true;
  const store = await createStore({ storage: memStorage(), client }).sync();
  assert.equal(store.online, true);
  assert.equal(store.sourceOf('Smug smile'), 'file');
  assert.equal(store.getClip('Smug smile').duration, 9, 'file version replaces the preset');
  assert.equal(
    store.sourceOf('Curious look-around'),
    'bundled',
    'individual JSON files stay available as fallback',
  );
  assert.ok(store.loadErrors.some((e) => e.includes('bad.json')));

  // editing a file-backed clip that overrides a bundled file rewrites the same server file
  const r = await store.saveClip({ ...store.getClip('Smug smile'), duration: 4 });
  assert.equal(r.id, 'smug');
  assert.equal(files.clips.get('smug').duration, 4);

  // new clip -> new file with slug id, collisions get a suffix
  const a = await store.saveClip({ name: 'Wave Hello!', duration: 2 });
  const b = await store.saveClip({ name: 'wave hello', duration: 2 });
  assert.equal(a.id, 'wave_hello');
  assert.equal(b.id, 'wave_hello_2');
  assert.equal(files.clips.size, 4);

  // deleting a server file that shadowed a bundled file restores the JSON fallback
  await store.deleteClip('Smug smile');
  assert.equal(files.clips.has('smug'), false);
  assert.equal(store.sourceOf('Smug smile'), 'bundled');
  assert.ok(calls.includes('remove:clips:smug'));

  // sequences are files too
  const sq = await store.saveSequence({ name: 'Seq 1', steps: [{ clip: 'Other', transition: 0.2 }] });
  assert.equal(sq.id, 'seq_1');
  assert.ok(files.sequences.has('seq_1'));
});

test('server failure on save surfaces as an error and keeps the old state', async () => {
  const { client } = fakeServer();
  const store = await createStore({ storage: memStorage(), client }).sync();
  client.save = async () => {
    throw new Error('API key is missing');
  };
  await assert.rejects(store.saveClip({ name: 'Nope', duration: 1 }), /API key/);
  assert.equal(store.getClip('Nope'), null);
});

test('exportBundledFilesToServer writes each individual JSON file once', async () => {
  const { client, files } = fakeServer();
  const store = await createStore({ storage: memStorage(), client }).sync();
  const n = await store.exportBundledFilesToServer();
  assert.equal(n, bundledClips.length + bundledSequences.length);
  assert.ok(files.clips.has('smug_smile'));
  assert.equal(await store.exportBundledFilesToServer(), 0, 'second run writes nothing');
  const offline = await createStore({
    storage: memStorage(),
    client: fakeServer({ online: false }).client,
  }).sync();
  await assert.rejects(offline.exportBundledFilesToServer(), /not reachable/);
});

// ---------------------------------------------------------------- hair + iris jelly

import { IrisJelly, JellySpring, IRIS_JELLY_DEFAULTS } from '../src/core/IrisJelly.js';
import { WindManager } from '../src/core/WindManager.js';

test('hair.* and iris.* channels parse with their ranges and survive normalizeClip', () => {
  assert.deepEqual(
    ['hair.windX', 'hair.windZ', 'hair.loose', 'hair.gain', 'iris.jelly', 'iris.squash', 'iris.scale'].map(
      (n) => parseChannel(n)?.type,
    ),
    ['hair', 'hair', 'hair', 'hair', 'iris', 'iris', 'iris'],
  );
  assert.equal(parseChannel('hair.gain').def, 1);
  assert.equal(parseChannel('iris.scale').min, 0.5);
  assert.equal(parseChannel('hair.nothing'), null);
  assert.equal(parseChannel('iris.__proto__'), null);
  const clip = normalizeClip({
    duration: 2,
    channels: {
      'hair.windX': [{ t: 0, v: 9 }],
      'iris.scale': [
        { t: 0, v: 9 },
        { t: 1, v: -9 },
      ],
      'iris.bogus': [{ t: 0, v: 1 }],
    },
  });
  assert.equal(clip.channels['hair.windX'][0].v, 1);
  assert.equal(clip.channels['iris.scale'][0].v, 1.5);
  assert.equal(clip.channels['iris.scale'][1].v, 0.5);
  assert.equal(clip.channels['iris.bogus'], undefined);
});

test('JellySpring overshoots and settles (underdamped), and stays stable for huge steps', () => {
  const sp = new JellySpring();
  let peak = 0;
  for (let i = 0; i < 120; i++) {
    sp.step(1 / 60, 0.18, 5.5, 0.24);
    peak = Math.max(peak, sp.x);
  }
  assert.ok(peak > 0.18 * 1.3, `overshoots the target (peak ${peak})`);
  for (let i = 0; i < 600; i++) sp.step(1 / 60, 0.18, 5.5, 0.24);
  near(sp.x, 0.18, 1e-3);
  const wild = new JellySpring();
  wild.step(5, 1, 20, 0.1); // a 5 s frame must not explode
  assert.ok(Number.isFinite(wild.x) && Math.abs(wild.x) < 5);
});

function fakeEyes(initialBlink = 0) {
  const bones = { leftEye: new THREE.Bone(), rightEye: new THREE.Bone() };
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [
        -0.6, -0.1, 0, -0.4, -0.1, 0, -0.5, 0.1, 0, 0.4, -0.1, 0, 0.6, -0.1, 0, 0.5, 0.1, 0, -0.55, 0.25, 0,
        -0.45, 0.25, 0, -0.5, 0.35, 0,
      ],
      3,
    ),
  );
  geometry.setAttribute(
    'skinIndex',
    new THREE.Uint16BufferAttribute(
      [
        0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        0, 0,
      ],
      4,
    ),
  );
  geometry.setAttribute(
    'skinWeight',
    new THREE.Float32BufferAttribute(
      [
        1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0,
        0, 0,
      ],
      4,
    ),
  );
  geometry.setIndex([6, 7, 8, 0, 1, 2, 3, 4, 5]);
  geometry.addGroup(0, 3, 0);
  geometry.addGroup(3, 6, 1);
  const mesh = new THREE.SkinnedMesh(geometry, [
    new THREE.MeshBasicMaterial({ name: 'Face' }),
    new THREE.MeshBasicMaterial({ name: 'EyeIris' }),
  ]);
  mesh.bind(new THREE.Skeleton([bones.leftEye, bones.rightEye]));
  const scene = new THREE.Group();
  scene.add(mesh);
  const values = { blink: initialBlink, blinkLeft: 0, blinkRight: 0 };
  const vrm = {
    getRawBoneNode: (n) => bones[n] ?? null,
    vrm: { scene, expressionManager: { getValue: (n) => values[n] ?? 0 } },
  };
  return { bones, values, vrm, mesh };
}

function irisHeight(mesh, side) {
  const position = mesh.geometry.getAttribute('position');
  const start = side === 'left' ? 0 : 3;
  const ys = [start, start + 1, start + 2].map((vertex) => position.getY(vertex));
  return Math.max(...ys) - Math.min(...ys);
}

function irisCenter(mesh, side) {
  const position = mesh.geometry.getAttribute('position');
  const start = side === 'left' ? 0 : 3;
  const vertices = [start, start + 1, start + 2];
  return {
    x: vertices.reduce((sum, vertex) => sum + position.getX(vertex), 0) / vertices.length,
    y: vertices.reduce((sum, vertex) => sum + position.getY(vertex), 0) / vertices.length,
  };
}

test('IrisJelly: a blink squashes the iris and it wobbles back to exactly 1', () => {
  const { mesh, values, vrm } = fakeEyes();
  const jelly = new IrisJelly(vrm, IRIS_JELLY_DEFAULTS);
  for (let i = 0; i < 30; i++) jelly.update(1 / 60);
  const baseHeight = irisHeight(mesh, 'left');

  values.blink = 1; // lid closes
  let minHeight = baseHeight;
  for (let i = 0; i < 12; i++) {
    jelly.update(1 / 60);
    minHeight = Math.min(minHeight, irisHeight(mesh, 'left'));
  }
  assert.ok(minHeight < baseHeight * 0.9, `squashed (${minHeight})`);

  values.blink = 0; // lid opens: jelly rebound must overshoot above 1
  let maxHeight = 0;
  for (let i = 0; i < 60; i++) {
    jelly.update(1 / 60);
    maxHeight = Math.max(maxHeight, irisHeight(mesh, 'left'));
  }
  assert.ok(maxHeight > baseHeight * 1.02, `rebounds past 1 (${maxHeight})`);
  for (let i = 0; i < 600; i++) jelly.update(1 / 60);
  near(irisHeight(mesh, 'left'), baseHeight, 1e-3);
});

test('IrisJelly: winks are per eye, jelly=0 disables the wobble, scale and squash controls work, release restores', () => {
  const { mesh, values, vrm } = fakeEyes();
  const baseLeftHeight = irisHeight(mesh, 'left');
  const baseRightHeight = irisHeight(mesh, 'right');
  const leftCenter = irisCenter(mesh, 'left');
  const rightCenter = irisCenter(mesh, 'right');
  const untouchedFaceY = [6, 7, 8].map((vertex) => mesh.geometry.getAttribute('position').getY(vertex));
  const jelly = new IrisJelly(vrm, IRIS_JELLY_DEFAULTS);
  values.blinkLeft = 1;
  for (let i = 0; i < 15; i++) jelly.update(1 / 60);
  assert.ok(irisHeight(mesh, 'left') < baseLeftHeight * 0.9);
  near(irisHeight(mesh, 'right'), baseRightHeight, 1e-6);

  values.blinkLeft = 0;
  jelly.setControls({ jelly: 0 });
  for (let i = 0; i < 400; i++) jelly.update(1 / 60);
  values.blink = 1;
  for (let i = 0; i < 30; i++) jelly.update(1 / 60);
  near(irisHeight(mesh, 'left'), baseLeftHeight, 1e-3);

  values.blink = 0;
  jelly.setControls({ jelly: 1, scale: 1.2, squash: 0 });
  for (let i = 0; i < 400; i++) jelly.update(1 / 60);
  near(irisHeight(mesh, 'left'), baseLeftHeight * 1.2, 1e-3);
  near(irisHeight(mesh, 'right'), baseRightHeight * 1.2, 1e-3);
  const scaledLeftCenter = irisCenter(mesh, 'left');
  const scaledRightCenter = irisCenter(mesh, 'right');
  near(scaledLeftCenter.x, leftCenter.x, 1e-6);
  near(scaledLeftCenter.y, leftCenter.y, 1e-6);
  near(scaledRightCenter.x, rightCenter.x, 1e-6);
  near(scaledRightCenter.y, rightCenter.y, 1e-6);
  for (const [index, vertex] of [6, 7, 8].entries()) {
    near(mesh.geometry.getAttribute('position').getY(vertex), untouchedFaceY[index], 1e-6);
  }

  jelly.setControls({ scale: 1, leftScale: 1.3, rightScale: 0.8 });
  jelly.update(1 / 60);
  near(irisHeight(mesh, 'left'), baseLeftHeight * 1.3, 1e-3);
  near(irisHeight(mesh, 'right'), baseRightHeight * 0.8, 1e-3);

  jelly.setControls({ leftScale: 1, rightScale: 1, squash: 1 });
  for (let i = 0; i < 400; i++) jelly.update(1 / 60);
  assert.ok(irisHeight(mesh, 'left') < baseLeftHeight * 0.7, 'manual squash push');
  assert.ok(
    irisHeight(mesh, 'left') >= baseLeftHeight * (1 - IRIS_JELLY_DEFAULTS.maxSquash) - 1e-6,
    'limited by maxSquash',
  );

  jelly.release();
  near(irisHeight(mesh, 'left'), baseLeftHeight, 1e-6);
  near(irisHeight(mesh, 'right'), baseRightHeight, 1e-6);
});

test('IrisJelly is inert without eye bones / expression manager and with enabled=false', () => {
  const jelly = new IrisJelly({}, IRIS_JELLY_DEFAULTS);
  assert.doesNotThrow(() => {
    jelly.update(0.016);
    jelly.release();
  });
  const { mesh, values, vrm } = fakeEyes();
  const baseHeight = irisHeight(mesh, 'left');
  values.blink = 1;
  const off = new IrisJelly(vrm, { enabled: false });
  for (let i = 0; i < 20; i++) off.update(1 / 60);
  near(irisHeight(mesh, 'left'), baseHeight);
  assert.doesNotThrow(() =>
    new IrisJelly(vrm, IRIS_JELLY_DEFAULTS).setControls({ jelly: NaN, squash: Infinity, scale: 'x' }),
  );
});

function fakeSprings({ windEnabled }) {
  const joint = (name, gp = 0) => ({
    bone: { name },
    settings: {
      gravityDir: {
        x: 0,
        y: -1,
        z: 0,
        clone() {
          return { ...this };
        },
        set(x, y, z) {
          this.x = x;
          this.y = y;
          this.z = z;
          return this;
        },
        normalize() {
          const l = Math.hypot(this.x, this.y, this.z);
          this.x /= l;
          this.y /= l;
          this.z /= l;
          return this;
        },
        copy(o) {
          this.x = o.x;
          this.y = o.y;
          this.z = o.z;
          return this;
        },
      },
      gravityPower: gp,
      stiffness: 1,
      dragForce: 0.4,
    },
  });
  const joints = [
    joint('J_Sec_Hair1_01'),
    joint('J_Sec_Hair1_02'),
    joint('J_Sec_L_CatEar_01'),
    joint('J_Sec_L_Bust1'),
  ];
  const wind = new WindManager({ springBoneManager: { joints } });
  wind.init({
    enabled: windEnabled,
    strength: 0.15,
    speed: 0.3,
    baseGravityPower: 0.08,
    categories: ['hair', 'catEar'],
  });
  return { wind, joints };
}

test('WindManager external push bends only the hair, even with the constant wind switched off', () => {
  const { wind, joints } = fakeSprings({ windEnabled: false });
  const cfg = { strength: 0.15, speed: 0.3, baseGravityPower: 0.08, pushStrength: 0.6 };
  wind.update(0.016, cfg);
  assert.equal(joints[0].settings.gravityDir.x, 0, 'no wind and no push: untouched');

  wind.setExternal({ x: 1 });
  wind.update(0.016, cfg);
  assert.ok(joints[0].settings.gravityDir.x > 0.4, 'hair pushed sideways');
  assert.equal(joints[0].settings.gravityPower, 0.08, 'gravityPower raised so the push has an effect');
  assert.equal(joints[2].settings.gravityDir.x, 0, 'cat ear not pushed');
  assert.equal(joints[3].settings.gravityDir.x, 0, 'bust not touched');

  wind.resetExternal();
  wind.update(0.016, cfg);
  near(joints[0].settings.gravityDir.x, 0, 1e-9);
});

test('WindManager leaves bust spring directions untouched', () => {
  const { wind, joints } = fakeSprings({ windEnabled: true });
  const cfg = { strength: 0.15, speed: 0.3, baseGravityPower: 0.08, pushStrength: 0.6 };
  for (let i = 0; i < 60; i++) wind.update(1 / 60, cfg);
  assert.equal(joints[3].settings.gravityDir.x, 0);
  assert.equal(joints[3].settings.gravityDir.y, -1);
  assert.equal(joints[3].settings.gravityDir.z, 0, 'bust receives no continuous wind force');
});

test('WindManager converts drag impulses to temporary bust forces and restores gravity afterwards', () => {
  const { wind, joints } = fakeSprings({ windEnabled: true });
  const cfg = { strength: 0.15, speed: 0.3, baseGravityPower: 0.08, pushStrength: 0.6 };
  const bustDirection = joints[3].settings.gravityDir;

  wind.setBustImpulse({ x: 1.5, z: -1.5 });
  wind.update(1 / 60, cfg);
  assert.ok(bustDirection.x > 0.5, 'drag produces a stronger bust deflection');
  assert.ok(bustDirection.z < -0.5);

  wind.setBustImpulse({});
  wind.update(1 / 60, cfg);
  assert.equal(bustDirection.x, 0);
  assert.equal(bustDirection.y, -1);
  assert.equal(bustDirection.z, 0, 'drag force is removed on release');
});

test('WindManager: loose makes the hair floppier and restores stiffness / drag afterwards; gain scales the noise', () => {
  const { wind, joints } = fakeSprings({ windEnabled: true });
  const cfg = { strength: 0.15, speed: 0.3, baseGravityPower: 0.08, pushStrength: 0.6 };
  wind.setExternal({ loose: 1 });
  wind.update(0.016, cfg);
  near(joints[0].settings.stiffness, 0.2);
  near(joints[0].settings.dragForce, 0.16);
  assert.equal(joints[2].settings.stiffness, 1, 'only hair becomes floppy');
  wind.setExternal({ loose: 0 });
  wind.update(0.016, cfg);
  near(joints[0].settings.stiffness, 1);
  near(joints[0].settings.dragForce, 0.4);

  // gain 0 -> the constant noise is off, gain 3 -> stronger sway than gain 1
  const sway = (gain) => {
    const f = fakeSprings({ windEnabled: true });
    f.wind.setExternal({ gain });
    let m = 0;
    for (let i = 0; i < 400; i++) {
      f.wind.update(0.05, cfg);
      m = Math.max(m, Math.abs(f.joints[0].settings.gravityDir.x));
    }
    return m;
  };
  assert.ok(sway(0) < 1e-9);
  assert.ok(sway(3) > sway(1) * 2);
});

test('player drives hair and iris controls and releases them when the clip is over', () => {
  const calls = { wind: [], reset: 0, iris: [], irisReset: 0 };
  const irisControls = { jelly: 1, squash: 0, scale: 1, leftScale: 1.3, rightScale: 0.8 };
  const motionBlocks = {
    setBoneRotation() {},
    setEyelidOpenness() {},
    resetEyelidControls() {},
    setLookDirection() {},
    setActive() {},
    irisJelly: {
      setControls: (v) => {
        calls.iris.push(v);
        Object.assign(irisControls, v);
      },
      resetControls: () => {
        calls.irisReset++;
      },
    },
  };
  const wind = {
    setExternal: (v) => calls.wind.push(v),
    resetExternal: () => {
      calls.reset++;
    },
  };
  const player = new TimelinePlayer({ motionBlocks, wind });
  const clip = normalizeClip({
    duration: 1,
    blendIn: 0,
    blendOut: 0.2,
    channels: {
      'hair.windX': [{ t: 0, v: 0.5 }],
      'hair.loose': [{ t: 0, v: 0.7 }],
      'iris.jelly': [{ t: 0, v: 1.5 }],
      'iris.scale': [{ t: 0, v: 1.1 }],
    },
  });
  player.play(clip, { transition: 0 });
  run(player, 0.4);
  const last = calls.wind.at(-1);
  near(last.x, 0.5);
  near(last.loose, 0.7);
  assert.equal(last.z, 0);
  assert.equal(last.gain, 1);
  const irisLast = calls.iris.at(-1);
  near(irisLast.jelly, 1.5);
  near(irisLast.scale, 1.1);
  assert.equal(irisLast.squash, 0);
  run(player, 2);
  assert.equal(player.isPlaying, false);
  assert.equal(calls.reset, 1, 'hair released once');
  assert.equal(calls.irisReset, 0, 'timeline exit does not reset manual iris sizes');
  assert.equal(irisControls.leftScale, 1.3);
  assert.equal(irisControls.rightScale, 0.8);
  assert.deepEqual(calls.iris.at(-1), { jelly: 1, squash: 0, scale: 1 });
});

test('the wobbly-eyes JSON file uses hair + iris channels', () => {
  const p = bundledClips.find((c) => c.name === 'Head toss, wobbly eyes');
  assert.ok(p);
  for (const ch of ['hair.windX', 'hair.loose', 'iris.jelly', 'iris.squash', 'iris.scale'])
    assert.ok(p.channels[ch], ch);
  assert.ok(sampleKeys(p.channels['hair.windX'], 0.3) > 0.8);
});
