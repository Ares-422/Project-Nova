import test from 'node:test';
import assert from 'node:assert/strict';
import { PoseRunner } from '../src/core/PoseRunner.js';

function make(poses, nowRef = { t: 0 }) {
  const calls = [];
  let listCalls = 0;
  const runner = new PoseRunner({
    client: {
      list: async () => {
        listCalls++;
        return { poses };
      },
    },
    motionBlocks: { applyPose: (p) => calls.push(['apply', p.name]), resetPose: () => calls.push(['reset']) },
    now: () => nowRef.t,
  });
  return { runner, calls, listCalls: () => listCalls, nowRef };
}

test('applies a known pose after resetting the previous one', async () => {
  const { runner, calls } = make([{ id: 'shy', pose: { name: 'shy' } }]);
  assert.equal(await runner.play('shy'), true);
  assert.deepEqual(calls, [['reset'], ['apply', 'shy']]);
  assert.equal(runner.current, 'shy');
});

test('neutral releases the pose', async () => {
  const { runner, calls } = make([]);
  assert.equal(await runner.play('neutral'), true);
  assert.deepEqual(calls, [['reset']]);
  assert.equal(runner.current, null);
});

test('reset releases a held pose', async () => {
  const { runner, calls } = make([{ id: 'shy', pose: { name: 'shy' } }]);
  await runner.play('shy');
  runner.reset();
  assert.deepEqual(calls, [['reset'], ['apply', 'shy'], ['reset']]);
  assert.equal(runner.current, null);
});

test('unknown pose is skipped and re-sync is rate limited', async () => {
  const { runner, listCalls, nowRef } = make([{ id: 'shy', pose: { name: 'shy' } }]);
  nowRef.t = 100000;
  assert.equal(await runner.play('nope'), false);
  assert.equal(await runner.play('nope'), false);
  assert.equal(listCalls(), 1);
  nowRef.t += 31000;
  await runner.play('nope');
  assert.equal(listCalls(), 2);
});
