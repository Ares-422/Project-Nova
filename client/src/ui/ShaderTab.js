// src/ui/ShaderTab.js
// UI of the "Shader" tab in the debug panel: controls from SHADER_SCHEMA, presets,
// JSON export (download/copy/text field) and import (file/paste).
// Pure DOM logic; the values live in ShaderSettings (core/ToonSettings.js).

import { SHADER_SCHEMA, PRESETS } from '../core/ToonSettings.js';

/**
 * @param {HTMLElement} root           Tab-Container
 * @param {import('../core/ToonSettings.js').ShaderSettings} settings
 * @param {{createSection:Function, createButton:Function}} ui  helpers from DebugSystem
 * @returns {() => void} cleanup function
 */
export function buildShaderTab(root, settings, ui) {
  const cleanups = [];
  const refreshers = []; // called on preset/import to sync the controls

  if (!settings) {
    const note = document.createElement('div');
    note.textContent = 'Shader settings are not available.';
    note.classList.add('dbg-empty');
    root.appendChild(note);
    return () => {};
  }

  // ---------- Preset / file actions ----------
  const top = ui.createSection('Preset & JSON');
  top.open = true;

  const presetRow = document.createElement('div');
  presetRow.classList.add('dbg-row');
  const presetLabel = document.createElement('span');
  presetLabel.textContent = 'Preset';
  presetLabel.classList.add('dbg-label', 'dbg-fixed');
  const presetSelect = document.createElement('select');
  for (const [key, p] of Object.entries(PRESETS)) {
    const o = document.createElement('option');
    o.value = key;
    o.textContent = p.label;
    presetSelect.appendChild(o);
  }
  const customOpt = document.createElement('option');
  customOpt.value = 'custom';
  customOpt.textContent = 'Custom';
  presetSelect.appendChild(customOpt);
  presetRow.append(presetLabel, presetSelect);
  top.appendChild(presetRow);

  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.placeholder = 'Name (optional, goes into the JSON)';
  nameInput.maxLength = 80;
  nameInput.value = settings.name || '';
  nameInput.addEventListener('input', () => {
    settings.name = nameInput.value;
  });
  top.appendChild(nameInput);

  const status = document.createElement('div');
  status.classList.add('dbg-status');
  const say = (msg, bad = false) => {
    status.textContent = msg;
    status.dataset.kind = bad ? 'error' : 'info';
  };

  const area = document.createElement('textarea');
  area.rows = 6;
  area.spellcheck = false;
  area.placeholder = 'Paste JSON here and click "Import from text" …';

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = 'application/json,.json';
  fileInput.hidden = true;

  const report = (res, what) => {
    if (!res.ok) {
      say(`${what} failed: ${res.error}`, true);
      return;
    }
    say(res.warnings.length ? `${what} OK, with notes:\n- ${res.warnings.join('\n- ')}` : `${what} OK`);
  };

  const exportBtn = ui.createButton('Export JSON', () => {
    const json = settings.exportString(nameInput.value);
    area.value = json;
    try {
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const slug =
        (nameInput.value || 'nova-shader')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'nova-shader';
      a.href = url;
      a.download = `${slug}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      say('Exported. The JSON is also in the text box below.');
    } catch (err) {
      say(`Download failed (${err.message}); copy the JSON from the text box.`, true);
    }
  });
  const copyBtn = ui.createButton('Copy JSON', async () => {
    const json = settings.exportString(nameInput.value);
    area.value = json;
    try {
      await navigator.clipboard.writeText(json);
      say('Copied to clipboard.');
    } catch {
      area.select();
      say('Clipboard blocked - the JSON is selected in the text box, press Ctrl+C.');
    }
  });
  const importFileBtn = ui.createButton('Import JSON file…', () => fileInput.click());
  const importTextBtn = ui.createButton('Import from text', () => {
    if (!area.value.trim()) {
      say('Text box is empty.', true);
      return;
    }
    report(settings.load(area.value), 'Import');
  });
  const resetBtn = ui.createButton('Reset to Endfield default', () => {
    settings.reset();
    say('Reset.');
  });

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    if (file.size > 256 * 1024) {
      say('File too large for a settings file.', true);
      return;
    }
    try {
      const text = await file.text();
      area.value = text;
      report(settings.load(text), `Import "${file.name}"`);
    } catch (err) {
      say(`Could not read file: ${err.message}`, true);
    }
  });

  presetSelect.addEventListener('change', () => {
    if (presetSelect.value === 'custom') return;
    settings.applyPreset(presetSelect.value);
    say(`Preset "${PRESETS[presetSelect.value].label}" applied.`);
  });

  const actions = document.createElement('div');
  actions.className = 'dbg-grid';
  actions.append(exportBtn, copyBtn, importFileBtn, importTextBtn);
  top.append(status, actions, area, resetBtn, fileInput);
  root.appendChild(top);

  // ---------- Controls per group ----------
  for (const group of SHADER_SCHEMA) {
    const section = ui.createSection(group.title);
    section.open = Boolean(group.open);
    const body = document.createElement('div');
    body.classList.add('dbg-stack');
    for (const c of group.controls) body.appendChild(buildControl(c, settings, refreshers));
    section.appendChild(body);
    root.appendChild(section);
  }

  const syncAll = () => {
    presetSelect.value = PRESETS[settings.presetName] ? settings.presetName : 'custom';
    nameInput.value = settings.name || '';
    for (const fn of refreshers) fn();
  };
  const unsub = settings.subscribe((_v, info) => {
    if (info?.source !== 'set') syncAll();
    else presetSelect.value = 'custom';
  });
  cleanups.push(unsub);
  syncAll();

  return () => cleanups.forEach((fn) => fn());
}

function buildControl(c, settings, refreshers) {
  const row = document.createElement('div');
  row.classList.add('dbg-row');
  if (c.hint) row.title = c.hint;

  const label = document.createElement('label');
  label.textContent = c.label;
  label.classList.add('dbg-bone-title');
  row.appendChild(label);

  if (c.type === 'range') {
    const input = document.createElement('input');
    input.type = 'range';
    input.min = c.min;
    input.max = c.max;
    input.step = c.step;
    const out = document.createElement('span');
    out.classList.add('dbg-value', 'dbg-fixed');
    const decimals = Math.max(0, (String(c.step).split('.')[1] || '').length);
    const show = (v) => {
      out.textContent = Number(v).toFixed(decimals);
    };
    input.addEventListener('input', () => {
      show(settings.set(c.path, Number(input.value)));
    });
    // double-click = default of this control
    input.addEventListener('dblclick', () => {
      const v = settings.set(c.path, c.def);
      input.value = v;
      show(v);
    });
    refreshers.push(() => {
      const v = settings.getValue(c.path);
      input.value = v;
      show(v);
    });
    row.append(input, out);
  } else if (c.type === 'color') {
    const input = document.createElement('input');
    input.type = 'color';
    input.addEventListener('input', () => {
      settings.set(c.path, input.value);
    });
    refreshers.push(() => {
      input.value = settings.getValue(c.path);
    });
    row.appendChild(input);
  } else if (c.type === 'toggle') {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.addEventListener('change', () => {
      settings.set(c.path, input.checked);
    });
    refreshers.push(() => {
      input.checked = Boolean(settings.getValue(c.path));
    });
    row.appendChild(input);
  } else {
    const input = document.createElement('input');
    input.type = 'text';
    input.addEventListener('change', () => {
      input.value = settings.set(c.path, input.value);
    });
    refreshers.push(() => {
      input.value = settings.getValue(c.path);
    });
    row.appendChild(input);
  }
  return row;
}
