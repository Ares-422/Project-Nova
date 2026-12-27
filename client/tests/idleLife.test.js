import test from 'node:test';
import assert from 'node:assert/strict';
import { IdleLife, envelope, keyframes } from '../src/core/IdleLife.js';

// ---- small fakes (no THREE dependency) -------------------------------

function seeded(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

class Quat {
  constructor(x = 0, y = 0, z = 0, w = 1) {
    this.x = x;
    this.y = y;
    this.z = z;
    this.w = w;
  }
  set(x, y, z, w) {
    this.x = x;
    this.y = y;
    this.z = z;
    this.w = w;
    return this;
  }
}

function angleOf(q) {
  return 2 * Math.acos(Math.min(1, Math.abs(q.w)));
}

function makeWorld({ audioPlaying = false } = {}) {
  const expressions = new Map(); // name -> value (only what was written)
  const bones = {};
  for (const n of [
    'hips',
    'spine',
    'chest',
    'upperChest',
    'neck',
    'head',
    'leftShoulder',
    'rightShoulder',
    'leftUpperArm',
    'rightUpperArm',
    'leftUpperLeg',
    'rightUpperLeg',
    'leftLowerLeg',
    'rightLowerLeg',
  ]) {
    bones[n] = { quaternion: new Quat(), position: { x: 0, y: 0, z: 0 } };
  }
  const ears = [
    { name: 'J_Opt_L_CatEar1_01', quaternion: new Quat(0.1, 0, 0, Math.sqrt(1 - 0.01)) },
    { name: 'J_Opt_R_CatEar1_01', quaternion: new Quat(0.1, 0, 0, Math.sqrt(1 - 0.01)) },
    { name: 'J_Opt_L_CatEar2_01', quaternion: new Quat() }, // spring chain, must NOT be touched
  ];
  const earRest = ears.map((e) => ({ ...e.quaternion }));

  const allNames = new Set([
    'aa',
    'blink',
    'blinkLeft',
    'blinkRight',
    'Fcl_BRW_Surprised',
    'Fcl_BRW_Sorrow',
    'Fcl_BRW_Joy',
    'Fcl_BRW_Angry',
    'Fcl_MTH_Small',
    'Fcl_MTH_Up',
    'Fcl_MTH_Down',
    'Fcl_EYE_Spread',
    'Fcl_EYE_Surprised',
    'Fcl_EYE_Joy',
  ]);
  const exprNames = new Set(['aa', 'blink', 'blinkLeft', 'blinkRight']);

  const eyePos = {
    x: 0,
    y: 0,
    z: 5,
    set(x, y, z) {
      this.x = x;
      this.y = y;
      this.z = z;
    },
  };
  const idle = {
    activeState: 'idle',
    isTransitioning: false,
    movementLocked: false,
    poseActive: false,
    movementController: { isPlayingExternal: false },
    eyeTgtPos: eyePos,
    eyeLookAtTarget: { position: { x: 0, y: 0, z: 5 } },
    headTgt: { x: 0, y: 0, z: 0 },
    idleLookingAtUser: false,
    lifeLidBias: 0,
    lifeBlinkSpeedScale: 1,
    lifeBlinkIntervalScale: 1,
  };
  const audio = { isPlaying: audioPlaying };
  const impulses = [];
  const wind = { setCategoryImpulse: (cat, v) => impulses.push([cat, v.x]) };
  const warnings = [];

  const vrm = {
    vrm: { scene: { traverse: (fn) => ears.forEach(fn) } },
    expressionManager: { getExpression: (n) => (exprNames.has(n) ? {} : null) },
    hasCustomMorph: (n) => allNames.has(n) && !exprNames.has(n),
    setExpression: (n, v) => {
      if (!allNames.has(n)) {
        warnings.push(n);
        return false;
      }
      expressions.set(n, v);
      return true;
    },
    getRawBoneNode: (n) => bones[n] ?? null,
  };
  return { vrm, idle, audio, wind, expressions, bones, ears, earRest, impulses, warnings };
}

function resetBones(bones) {
  // simulates VRMHumanoidRig.update(): raw bones are reset every frame
  for (const b of Object.values(bones)) {
    b.quaternion.set(0, 0, 0, 1);
    b.position.x = 0;
    b.position.y = 0;
  }
}

function run(world, seconds, { life, fps = 60, each } = {}) {
  const dt = 1 / fps;
  const n = Math.round(seconds * fps);
  for (let i = 0; i < n; i++) {
    resetBones(world.bones);
    life.update(dt);
    each?.(i, i * dt);
  }
}

const make = (world, config = {}, seed = 7) =>
  new IdleLife({
    vrm: world.vrm,
    idle: world.idle,
    wind: world.wind,
    audio: world.audio,
    config,
    rng: seeded(seed),
    window: null,
  });

// ---- Tests -----------------------------------------------------------------

test('envelope and keyframes are bounded and end at 0', () => {
  assert.equal(envelope(-1, 1, 1, 1), 0);
  assert.equal(envelope(0.5, 1, 1, 1), 0.5 * 0.5 * (3 - 2 * 0.5));
  assert.equal(envelope(1.5, 1, 1, 1), 1);
  assert.equal(envelope(5, 1, 1, 1), 0);
  assert.equal(
    keyframes(0, [
      [0, 0],
      [1, 1],
    ]),
    0,
  );
  assert.equal(
    keyframes(2, [
      [0, 0],
      [1, 1],
    ]),
    1,
  );
});

test('10 minutes of idle: all values in 0..1, no NaN, nothing accumulates', () => {
  const w = makeWorld();
  const life = make(w);
  let maxBoneAngle = 0;
  let maxHips = 0;
  run(w, 600, {
    life,
    each: () => {
      for (const [n, v] of w.expressions) {
        assert.ok(Number.isFinite(v) && v >= 0 && v <= 1, `${n}=${v}`);
      }
      for (const b of Object.values(w.bones)) {
        assert.ok([b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w].every(Number.isFinite));
        maxBoneAngle = Math.max(maxBoneAngle, angleOf(b.quaternion));
        maxHips = Math.max(maxHips, Math.abs(b.position.x));
      }
    },
  });
  assert.ok(maxBoneAngle > 0.005, 'the body moves at all');
  assert.ok(maxBoneAngle < 0.35, `body offset stays small (max ${maxBoneAngle.toFixed(3)} rad)`);
  assert.ok(maxHips <= 0.0081, `hips shift at most 8 mm (was ${maxHips})`);
  assert.deepEqual(w.warnings, [], 'writes only channels the model has');
});

test('Brows, resting mouth, breath and pupil are driven', () => {
  const w = makeWorld();
  const life = make(w);
  const seen = new Set();
  run(w, 90, {
    life,
    each: () => {
      for (const [n, v] of w.expressions) if (v > 0) seen.add(n);
    },
  });
  for (const n of ['Fcl_MTH_Small', 'Fcl_MTH_Up', 'aa', 'Fcl_EYE_Spread'])
    assert.ok(seen.has(n), `${n} missing`);
  assert.ok(
    ['Fcl_BRW_Surprised', 'Fcl_BRW_Sorrow', 'Fcl_BRW_Joy', 'Fcl_BRW_Angry'].some((n) => seen.has(n)),
    'no brow',
  );
  assert.ok(life.stats.brows >= 5);
});

test('active pose keeps idle face animation but suppresses idle body, head and creature movement', () => {
  const w = makeWorld();
  w.idle.poseActive = true;
  const life = make(w);
  run(w, 5, { life });

  assert.ok((w.expressions.get('Fcl_MTH_Small') ?? 0) > 0, 'facial idle remains active');
  for (const [name, bone] of Object.entries(w.bones)) {
    assert.equal(angleOf(bone.quaternion), 0, `${name} stays still`);
  }
  assert.ok(
    w.ears.slice(0, 2).every((ear, i) => {
      const current = ear.quaternion;
      const rest = w.earRest[i];
      return current.x === rest.x && current.y === rest.y && current.z === rest.z && current.w === rest.w;
    }),
    'ears stay still',
  );
  assert.ok(
    w.impulses.every(([, x]) => x === 0),
    'idle wind impulses stay off',
  );
});

test('Brow pulses never repeat the same kind twice in a row', () => {
  const w = makeWorld();
  const life = make(w);
  const kinds = [];
  const orig = life._startBrowPulse.bind(life);
  life._startBrowPulse = (a) => {
    orig(a);
    kinds.push(life._lastBrow);
  };
  run(w, 300, { life });
  assert.ok(kinds.length > 15);
  for (let i = 1; i < kinds.length; i++) assert.notEqual(kinds[i], kinds[i - 1]);
});

test('Speaking fades everything out and resets the channels to 0', () => {
  const w = makeWorld();
  const life = make(w, { breathing: { intensity: 0 } }); // breathing continues while speaking; disabled here
  run(w, 30, { life });
  assert.ok(
    [...w.expressions.values()].some((v) => v > 0),
    'active before',
  );

  w.audio.isPlaying = true;
  run(w, 1.5, { life });
  for (const [n, v] of w.expressions) assert.equal(v, 0, `${n} should be 0`);
  assert.equal(w.idle.lifeLidBias, 0);
  // ears back to rest, tail impulse 0
  w.ears.slice(0, 2).forEach((e, i) => {
    assert.ok(Math.abs(e.quaternion.x - w.earRest[i].x) < 1e-9);
  });
  assert.equal(w.impulses.at(-1)[1], 0);
});

test('Ears are set absolutely (no accumulation), the spring chain stays untouched', () => {
  const w = makeWorld();
  const life = make(w);
  life.triggerGesture('earFlick', { side: 'both' });
  let maxDev = 0;
  run(w, 120, {
    life,
    each: () => {
      for (let i = 0; i < 2; i++) {
        const q = w.ears[i].quaternion;
        const dot = Math.abs(
          q.x * w.earRest[i].x + q.y * w.earRest[i].y + q.z * w.earRest[i].z + q.w * w.earRest[i].w,
        );
        maxDev = Math.max(maxDev, 2 * Math.acos(Math.min(1, dot)));
      }
    },
  });
  assert.ok(maxDev > 0.05, 'ear moves');
  assert.ok(maxDev < 0.6, `ear deflection stays bounded (${maxDev.toFixed(2)} rad)`);
  assert.deepEqual({ ...w.ears[2].quaternion }, { x: 0, y: 0, z: 0, w: 1 });
});

test('Tail impulses stay within the allowed range and really wag', () => {
  const w = makeWorld();
  const life = make(w);
  life.triggerGesture('tailSwish');
  run(w, 5, { life });
  const xs = w.impulses.filter(([c]) => c === 'tail').map(([, x]) => x);
  assert.ok(Math.max(...xs) > 0.2 && Math.min(...xs) < -0.2, 'both directions');
  assert.ok(xs.every((x) => Math.abs(x) <= 0.8));
});

test('Gaze jumps: targets in range, head follows, state is restored', () => {
  const w = makeWorld();
  const life = make(w);
  const kinds = new Set();
  let maxEye = 0;
  run(w, 240, {
    life,
    each: () => {
      const g = life.snapshot().gaze;
      if (g) kinds.add(g);
      maxEye = Math.max(maxEye, Math.abs(w.idle.eyeTgtPos.x));
      assert.ok(
        Math.abs(w.idle.headTgt.y) <= 0.4 && Math.abs(w.idle.headTgt.x) <= 0.4,
        'head target bounded',
      );
    },
  });
  assert.ok(kinds.size >= 3, `several gaze kinds (${[...kinds]})`);
  assert.ok(maxEye <= 3.5 + 1e-9);
  assert.ok(life.stats.gazes >= 15);
});

test('A gaze spanning a state change does not overwrite the new targets', () => {
  const w = makeWorld();
  const life = make(w);
  // run until a gaze is active
  let guard = 0;
  while (!life.snapshot().gaze && guard++ < 20000) {
    resetBones(w.bones);
    life.update(1 / 60);
  }
  assert.ok(life.snapshot().gaze, 'gaze active');
  w.idle.activeState = 'listening';
  w.idle.eyeTgtPos.set(0, 0, 5);
  w.idle.headTgt = { x: 0, y: 0, z: 0 };
  run(w, 1, { life });
  assert.equal(w.idle.eyeTgtPos.x, 0);
  assert.equal(w.idle.headTgt.y, 0);
  assert.equal(life.snapshot().gaze, null);
});

test('Tiredness: grows only in quiet idle, yawning triggers, activity resets', () => {
  const w = makeWorld();
  const life = make(w, {
    tired: { startSec: 20, rampSec: 40, yawnMinIntervalSec: 10, yawnMaxIntervalSec: 15 },
  });
  run(w, 30, { life });
  assert.ok(life.snapshot().tired < 0.3);
  run(w, 150, { life });
  assert.ok(life.stats.yawns >= 1, 'yawned');
  assert.ok(w.idle.lifeBlinkSpeedScale <= 1 && w.idle.lifeBlinkIntervalScale >= 1);
  assert.ok(w.idle.lifeLidBias > 0 || life.snapshot().tired > 0.2, 'eyelids get heavier');

  life.idleSec = 0; // e.g. mouse movement
  w.audio.isPlaying = true;
  run(w, 60, { life });
  assert.equal(life.snapshot().idleSec, 0);
  assert.ok(life.snapshot().tired < 0.15, 'tiredness fades');
});

test('Gestures: each runs through, never repeats directly, ends at 0', () => {
  const w = makeWorld();
  const life = make(w);
  const order = [];
  const orig = life._startGesture.bind(life);
  life._startGesture = (name, p) => {
    const ok = orig(name, p);
    if (ok) order.push(name);
    return ok;
  };
  run(w, 900, { life });
  for (let i = 1; i < order.length; i++) {
    if (order[i] === order[i - 1]) assert.fail(`${order[i]} twice in a row`);
  }
  assert.ok(new Set(order).size >= 4, `variety: ${new Set(order)}`);
  for (const g of ['shrug', 'sigh', 'curiousTilt', 'earFlick', 'tailSwish', 'yawn']) {
    const w2 = makeWorld();
    const l2 = make(w2);
    l2.triggerGesture(g);
    run(w2, 6, { life: l2 });
    assert.equal(l2.snapshot().gestures.length, 0, `${g} ends`);
  }
});

test('enabled=false: writes nothing', () => {
  const w = makeWorld();
  const life = make(w, { enabled: false });
  run(w, 10, { life });
  assert.equal(w.expressions.size, 0);
  assert.equal(w.impulses.length, 0);
});

test('Lid bias follows the gaze downward', () => {
  const w = makeWorld();
  const life = make(w, { gaze: { enabled: false }, gestures: { enabled: false } });
  w.idle.eyeLookAtTarget.position.y = -1.5;
  run(w, 5, { life });
  assert.ok(w.idle.lifeLidBias > 0.15 && w.idle.lifeLidBias <= 0.2 + 1e-9, `bias=${w.idle.lifeLidBias}`);
  w.idle.eyeLookAtTarget.position.y = 1.5;
  run(w, 2, { life });
  assert.ok(w.expressions.get('Fcl_EYE_Surprised') > 0.05);
});

test('Typing triggers a glance at the input field, focus triggers a look-up', () => {
  const listeners = {};
  const fakeWin = {
    innerWidth: 1000,
    innerHeight: 800,
    addEventListener: (t, fn) => {
      (listeners[t] ||= []).push(fn);
    },
    removeEventListener: () => {},
  };
  const w = makeWorld();
  const life = new IdleLife({
    vrm: w.vrm,
    idle: w.idle,
    wind: w.wind,
    audio: w.audio,
    rng: seeded(3),
    window: fakeWin,
  });
  run(w, 3, { life });
  listeners.keydown[0]({ target: { tagName: 'INPUT' } });
  run(w, 0.3, { life });
  assert.equal(life.snapshot().gaze, 'input');
  assert.ok(w.idle.eyeTgtPos.y < -1, 'gaze downward');

  const before = life.stats.gazes;
  run(w, 5, { life });
  listeners.focus[0]();
  assert.equal(life.snapshot().gaze, 'camera');
  assert.ok(life.stats.gazes > before);

  listeners.mousemove[0]({ clientX: 900, clientY: 100 });
  assert.equal(life.snapshot().idleSec, 0);
});

// ---- Breathing ---------------------------------------------------------------

function breathRange(w, life, seconds, bone, axisFn) {
  let min = Infinity;
  let max = -Infinity;
  run(w, seconds, {
    life,
    each: () => {
      const v = axisFn(w.bones[bone]);
      min = Math.min(min, v);
      max = Math.max(max, v);
    },
  });
  return max - min;
}

test('Breathing moves chest, shoulders, legs, hips as well as hair/ear/tail/bust impulses', () => {
  const w = makeWorld();
  const life = make(w);
  life.configureBreathing({ intensity: 2 });
  const chest = breathRange(w, life, 20, 'upperChest', (b) => b.quaternion.x);
  const shoulder = breathRange(w, life, 20, 'leftShoulder', (b) => b.quaternion.z);
  const leg = breathRange(w, life, 20, 'leftUpperLeg', (b) => b.quaternion.x);
  const hipsY = breathRange(w, life, 20, 'hips', (b) => b.position.y);
  assert.ok(chest > 0.01, `chest ${chest}`);
  assert.ok(shoulder > 0.01, `shoulder ${shoulder}`);
  assert.ok(leg > 0.002, `leg ${leg}`);
  assert.ok(hipsY > 0.002, `hips ${hipsY}`);
  for (const cat of ['hair', 'bust', 'catEar', 'tail']) {
    const v = w.impulses.filter(([c]) => c === cat).map(([, x]) => x);
    assert.ok(v.length && v.every((x) => Math.abs(x) <= 0.8), `${cat} in range`);
  }
});

test('Breathing scales with intensity; intensity 0 = no movement', () => {
  const amp = (intensity) => {
    const w = makeWorld();
    const life = make(w);
    life.configureBreathing({ intensity });
    return breathRange(w, life, 20, 'upperChest', (b) => b.quaternion.x);
  };
  const a1 = amp(1);
  const a3 = amp(3);
  assert.ok(a3 > a1 * 2, `3x clearly stronger than 1x (${a1} vs ${a3})`);
  assert.equal(amp(0), 0);
});

test('Breathing continues while speaking (weakened) and does not accumulate', () => {
  const w = makeWorld({ audioPlaying: true });
  const life = make(w);
  life.configureBreathing({ intensity: 2, activeFactor: 0.75 });
  const talk = breathRange(w, life, 20, 'upperChest', (b) => b.quaternion.x);
  assert.ok(talk > 0.005, `breathes while speaking (${talk})`);
  const bound = breathRange(w, life, 120, 'upperChest', (b) => b.quaternion.x);
  assert.ok(bound < 0.2, `stays bounded (${bound})`);
});
