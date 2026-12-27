// src/systems/debug/characterSections.js
// Debug panel: relationship, expression and motion block sections.

import { CONFIG } from '../../../config/default.config.js';
import { MotionBlockController } from '../../core/MotionBlockController.js';
import { apiKeyHeaders } from '../../utils/apiKey.js';
import { isEyeControlExpression } from './shared.js';

/** Methods of DebugSystem; `this` is the DebugSystem instance. */
export const characterSectionsMethods = {
  /** Relationship level and mood from the chat server; the level can be set for testing. */
  _addBondSection() {
    const section = this._createSection('Relationship');
    const readout = document.createElement('div');
    readout.className = 'dbg-readout';
    readout.textContent = 'Not loaded';
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'Set level');
    for (let level = 1; level <= 5; level += 1) {
      const option = document.createElement('option');
      option.value = String(level);
      option.textContent = `Level ${level}`;
      select.appendChild(option);
    }

    const request = async (options = {}) => {
      try {
        const response = await fetch(`${CONFIG.endpoints.chatServerHttp}/bond`, {
          ...options,
          headers: { 'Content-Type': 'application/json', ...apiKeyHeaders() },
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        if (!data.enabled) {
          readout.textContent = 'Disabled in main_chat.yaml';
          return;
        }
        select.value = String(data.level);
        readout.textContent =
          `${data.name} (level ${data.level}) · ${data.points}` +
          `${data.next_at ? ` / ${data.next_at}` : ''} points · ${data.style}` +
          (data.mood ? ` · mood: ${data.mood.label}` : '');
      } catch (err) {
        readout.textContent = `Chat server not reachable (${err.message})`;
      }
    };

    section.append(
      readout,
      this._row(
        select,
        this._createButton('Set level', () =>
          request({ method: 'POST', body: JSON.stringify({ level: Number(select.value) }) }),
        ),
        this._createButton('Refresh', () => request(), 'quiet'),
      ),
    );
    this.panel.appendChild(section);
    this._refreshBond = () => request();
  },

  _addExpressionSection() {
    const section = this._createSection('Expressions');

    const exprList = this.expressionManager
      .getAvailableExpressions()
      .filter((expr) => !isEyeControlExpression(expr));

    const hint = document.createElement('div');
    hint.textContent = 'Eye controls are available under Motion Blocks.';
    hint.classList.add('dbg-hint');
    section.appendChild(hint);

    const grid = document.createElement('div');
    grid.classList.add('dbg-grid', 'dbg-wide-gap');

    for (const expr of exprList) {
      const container = document.createElement('div');

      const labelRow = document.createElement('div');

      labelRow.classList.add('dbg-slider-head');

      const label = document.createElement('span');

      label.textContent = expr;

      label.classList.add('dbg-bone-title');

      const valDisplay = document.createElement('span');

      valDisplay.textContent = '0.00';

      valDisplay.classList.add('dbg-value');

      const slider = document.createElement('input');

      slider.type = 'range';
      slider.className = 'debug-slider';
      slider.min = 0;
      slider.max = 1;
      slider.step = 0.01;

      const initialValue = this.expressionManager.getExpressionValue(expr);

      slider.value = String(initialValue);

      slider.addEventListener('input', (e) => {
        const val = parseFloat(e.target.value);

        this.expressionManager.setExpressionValue(expr, val);
        valDisplay.textContent = val.toFixed(2);
      });

      labelRow.appendChild(label);
      labelRow.appendChild(valDisplay);

      container.appendChild(labelRow);
      container.appendChild(slider);
      grid.appendChild(container);

      this.expressionControls.set(expr, {
        slider,
        value: valDisplay,
      });
    }

    if (exprList.length) {
      section.appendChild(grid);
    } else {
      const empty = document.createElement('div');
      empty.textContent = 'No facial expressions available for this model.';
      empty.classList.add('dbg-empty');
      section.appendChild(empty);
    }

    const resetAllBtn = this._createButton('Reset expressions', () => {
      this.expressionManager.reset();

      for (const controls of this.expressionControls.values()) {
        controls.slider.value = '0';
        controls.value.textContent = '0.00';
      }
    });

    section.appendChild(resetAllBtn);

    this.panel.appendChild(section);
  },

  _addMotionBlocksSection() {
    const section = this._createSection('Motion Blocks');
    const intro = document.createElement('div');
    intro.textContent =
      'Toggle motion blocks, rotate the eyes, adjust eyelid openness and iris size. Body poses and bone rotations live in the Poses tab.';
    intro.classList.add('dbg-hint');
    section.appendChild(intro);

    for (const [category, names] of Object.entries(MotionBlockController.getCatalog())) {
      const heading = document.createElement('div');
      heading.textContent = category;
      heading.classList.add('dbg-heading');
      section.appendChild(heading);

      const grid = document.createElement('div');
      grid.classList.add('dbg-grid');
      for (const name of names) {
        const label = document.createElement('label');
        label.classList.add('dbg-check');
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = this.motionBlocks.isActive(name);
        input.addEventListener('change', () => this.motionBlocks.setActive(name, input.checked));
        const text = document.createElement('span');
        // "eyes.blink" under the "Eyes" heading reads as "blink"; the full id stays in the tooltip.
        const prefix = `${category.toLowerCase()}.`;
        text.textContent = name.startsWith(prefix) ? name.slice(prefix.length) : name;
        label.title = name;
        input.dataset.cmd = name;
        input.dataset.cmdGroup = 'Motion block';
        label.append(input, text);
        grid.appendChild(label);
      }
      section.appendChild(grid);
    }

    const eyeRotationControls = this._addBoneRotationControls(section, 'Eye / Iris Rotations', [
      ['leftEye', 'Left Eye / Iris'],
      ['rightEye', 'Right Eye / Iris'],
    ]);
    const eyelidControls = this._addEyelidOpennessControls(section);
    const irisSizeControls = this._addIrisSizeControls(section);
    const resetButton = this._createButton('Reset motion blocks and controls', () => {
      this.motionBlocks.reset();
      this.motionBlocks.resetBoneRotations();
      this.motionBlocks.resetEyelidControls();
      this.motionBlocks.irisJelly.resetControls();
      section.querySelectorAll('input[type="checkbox"]').forEach((input) => {
        input.checked = false;
      });
      for (const { slider, value } of eyeRotationControls) {
        slider.value = '0';
        value.textContent = '0°';
      }
      for (const control of eyelidControls) {
        control.slider.value = '100';
        control.value.textContent = '100%';
      }
      for (const control of irisSizeControls) {
        control.slider.value = '100';
        control.value.textContent = '100%';
      }
      this._poseUI?.syncSliders();
      this._poseUI?.markDirty();
    });
    section.appendChild(resetButton);
    this.panel.appendChild(section);
  },
};
