import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CustomAnimationRunner } from '../src/core/CustomAnimationRunner.js';
import { normalizeClip, normalizeSequence, resolveSequenceSteps } from '../src/core/AnimationTimeline.js';

const clip = (name, extra = {}) => normalizeClip({ name, duration: 2, ...extra });

function setup({ clips = [], sequences = [], syncAdds = null } = {}) {
  const calls = [];
  const items = {
    clips: new Map(clips.map((c) => [c.name, c])),
    sequences: new Map(sequences.map((s) => [s.name, s])),
  };
  const store = {
    getClip: (n) => items.clips.get(n) ?? null,
    getSequence: (n) => items.sequences.get(n) ?? null,
    sync: async () => {
      calls.push('sync');
      for (const c of syncAdds?.clips ?? []) items.clips.set(c.name, c);
    },
  };
  const timeline = {
    play: (c) => calls.push(`play ${c.name}`),
    playSequence: (steps, opts) =>
      calls.push(`seq ${steps.map((s) => s.clip.name).join('>')} loop=${opts.loop}`),
    stop: (opts) => calls.push(`stop ${opts.fade}`),
  };
  let t = 0;
  const runner = new CustomAnimationRunner({ timeline, store, now: () => t });
  return {
    runner,
    calls,
    advance: (ms) => {
      t += ms;
    },
  };
}

test('plays a clip and a sequence by name', async () => {
  const a = clip('A');
  const b = clip('B');
  const seq = normalizeSequence({
    name: 'S',
    steps: [{ clip: 'A' }, { clip: 'Gone' }, { clip: 'B', transition: 0.2 }],
  });
  const { runner, calls } = setup({ clips: [a, b], sequences: [seq] });
  assert.equal(await runner.play('clip', 'A'), true);
  assert.equal(await runner.play('sequence', 'S'), true);
  assert.deepEqual(calls, ['play A', 'seq A>B loop=false'], 'missing step is skipped');
});

test('unknown kind prefers a sequence, then a clip', async () => {
  const a = clip('Same');
  const seq = normalizeSequence({ name: 'Same', steps: [{ clip: 'Same' }] });
  const { runner, calls } = setup({ clips: [a], sequences: [seq] });
  await runner.play(undefined, 'Same');
  assert.equal(calls[0], 'seq Same loop=false');
});

test('a miss re-syncs the store once (rate limited) and then finds a freshly saved clip', async () => {
  const fresh = clip('Fresh');
  const { runner, calls, advance } = setup({ syncAdds: { clips: [fresh] } });
  assert.equal(await runner.play('clip', 'Fresh'), true);
  assert.deepEqual(calls, ['sync', 'play Fresh']);

  assert.equal(await runner.play('clip', 'Nope'), false); // within 5 s: no second sync
  assert.deepEqual(calls, ['sync', 'play Fresh']);
  advance(6000);
  assert.equal(await runner.play('clip', 'Nope'), false);
  assert.equal(calls.filter((c) => c === 'sync').length, 2);
});

test('a sequence whose clips are all missing does not start', async () => {
  const seq = normalizeSequence({ name: 'S', steps: [{ clip: 'Gone' }] });
  const { runner, calls } = setup({ sequences: [seq] });
  assert.equal(await runner.play('sequence', 'S'), false);
  assert.ok(!calls.some((c) => c.startsWith('seq')));
});

test('only endless animations are stopped at the end of a reply', async () => {
  const once = clip('Once');
  const loop = clip('Loop', { loop: true });
  const seqWithLoopStep = normalizeSequence({ name: 'SL', steps: [{ clip: 'Once' }, { clip: 'Loop' }] });
  const { runner, calls } = setup({ clips: [once, loop], sequences: [seqWithLoopStep] });

  await runner.play('clip', 'Once');
  runner.stopOwned();
  assert.ok(!calls.some((c) => c.startsWith('stop')), 'a finite clip plays to its end');

  await runner.play('clip', 'Loop');
  assert.equal(runner.looping, true);
  runner.stopOwned({ fade: 0.5 });
  assert.equal(calls.at(-1), 'stop 0.5');
  runner.stopOwned();
  assert.equal(calls.filter((c) => c.startsWith('stop')).length, 1, 'stopped only once');

  await runner.play('sequence', 'SL');
  assert.equal(runner.looping, true, 'a looping step keeps the sequence running');
});

test('description is kept, cleaned and optional', () => {
  assert.equal(normalizeClip({ name: 'X', description: '  looks   around \n' }).description, 'looks around');
  assert.equal('description' in normalizeClip({ name: 'X' }), false);
  assert.equal('description' in normalizeClip({ name: 'X', description: 42 }), false);
  assert.equal(normalizeSequence({ name: 'S', description: 'd', steps: [] }).description, 'd');
  assert.equal(normalizeClip({ name: 'X', description: 'a'.repeat(500) }).description.length, 160);
});

test('resolveSequenceSteps drops unknown clips and keeps transitions', () => {
  const a = clip('A');
  const steps = resolveSequenceSteps(
    {
      steps: [
        { clip: 'A', transition: 0.5 },
        { clip: 'Z', transition: 1 },
      ],
    },
    (n) => (n === 'A' ? a : null),
  );
  assert.deepEqual(steps, [{ clip: a, transition: 0.5 }]);
  assert.deepEqual(
    resolveSequenceSteps(null, () => null),
    [],
  );
});
