import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ShaderSettings,
  SHADER_SCHEMA,
  CONTROLS,
  PRESETS,
  SETTINGS_FORMAT,
  buildDefaults,
  getPath,
} from '../src/core/ToonSettings.js';

const mem = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), m };
};

test('Schema: unique paths, defaults within the allowed range', () => {
  const seen = new Set();
  for (const c of CONTROLS) {
    assert.ok(!seen.has(c.path), `duplicate: ${c.path}`);
    seen.add(c.path);
    if (c.type === 'range')
      assert.ok(c.def >= c.min && c.def <= c.max, `${c.path} default outside the range`);
    if (c.type === 'color') assert.match(c.def, /^#[0-9a-f]{6}$/i);
  }
  assert.ok(SHADER_SCHEMA.some((g) => g.id === 'breathing'));
});

test('Presets: every path exists, values valid', () => {
  for (const [name, p] of Object.entries(PRESETS)) {
    for (const path of Object.keys(p.values)) assert.ok(seenPath(path), `${name}: ${path} unknown`);
    const s = new ShaderSettings({ storage: null });
    s.applyPreset(name);
    assert.equal(s.presetName, name);
  }
});
const seenPath = (path) => CONTROLS.some((c) => c.path === path);

test('Export -> import is lossless', () => {
  const a = new ShaderSettings({ storage: null });
  a.set('rim.strength', 1.3);
  a.set('shadow.color', '#112233');
  a.set('breathing.intensity', 3.5);
  a.name = 'Test';
  const json = a.exportString();
  const parsed = JSON.parse(json);
  assert.equal(parsed.format, SETTINGS_FORMAT);
  const b = new ShaderSettings({ storage: null });
  const res = b.load(json);
  assert.ok(res.ok);
  assert.deepEqual(b.get(), a.get());
  assert.equal(b.name, 'Test');
});

test('Import: values are clamped, unknown discarded, junk rejected', () => {
  const s = new ShaderSettings({ storage: null });
  const r = s.load({
    format: SETTINGS_FORMAT,
    version: 1,
    settings: { rim: { strength: 999, bogus: 1 }, nope: { x: 1 }, shadow: { color: 'red' } },
  });
  assert.ok(r.ok);
  assert.ok(r.warnings.length > 0);
  const c = CONTROLS.find((x) => x.path === 'rim.strength');
  assert.equal(s.getValue('rim.strength'), c.max);
  assert.equal(s.getValue('shadow.color'), buildDefaults().shadow.color);
  assert.equal(s.get().nope, undefined);
  assert.equal(s.load('{broken').ok, false);
  assert.equal(s.load([1]).ok, false);
  assert.equal(s.load({ format: 'foreign', settings: {} }).ok, false);
  assert.throws(() => s.set('does.not.exist', 1));
});

test('A bare settings object is accepted; prototype pollution has no effect', () => {
  const s = new ShaderSettings({ storage: null });
  const r = s.load(
    JSON.parse(
      '{"rim":{"strength":0.2},"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}}}',
    ),
  );
  assert.ok(r.ok);
  assert.equal(s.getValue('rim.strength'), 0.2);
  assert.equal({}.polluted, undefined);
});

test('Persistence: localStorage round-trip and listener', async () => {
  const st = mem();
  const a = new ShaderSettings({ storage: st });
  let calls = 0;
  a.subscribe(() => calls++);
  a.set('outline.widthScale', 1.4);
  assert.equal(calls, 1);
  assert.ok(a.saveLocal());
  const b = new ShaderSettings({ storage: st });
  assert.ok(b.loadLocal());
  assert.equal(getPath(b.get(), 'outline.widthScale'), 1.4);
  a.dispose();
});
