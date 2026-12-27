// src/systems/debug/animationTabs.js
// Debug panel: timeline, animation and idle tabs.

import { CONFIG } from '../../../config/default.config.js';
import { MotionBlockController } from '../../core/MotionBlockController.js';
import { TimelineEditor } from '../../ui/TimelineEditor.js';

/** Methods of DebugSystem; `this` is the DebugSystem instance. */
export const animationTabsMethods = {
  _addTimelineSection() {
    const section = this._createSection('Custom animations');
    section.open = true;

    const intro = document.createElement('div');
    intro.textContent =
      'Choose an animation, add keyframes on the timeline, then save. Motion blocks, VFX and sequences are grouped below.';
    intro.classList.add('dbg-hint');
    section.appendChild(intro);

    const catalogOf = (controller) => {
      try {
        return controller?.getCatalog?.() ?? [];
      } catch (_) {
        return [];
      }
    };
    this._timelineEditor?.dispose();
    this._timelineEditor = new TimelineEditor({
      player: this.timeline,
      store: this.timelineStore,
      createButton: (text, onClick, variant) => this._createButton(text, onClick, variant),
      catalogs: {
        blocks: MotionBlockController.getCatalog(),
        expressions: CONFIG.expressions.all,
        vfx: {
          scene: catalogOf(this.sceneVFX),
          particle: catalogOf(this.particleVFX),
          avatar: catalogOf(this.avatarVFX),
        },
      },
    });
    this._timelineEditor.mount(section);
    this.panel.appendChild(section);
  },

  _addAnimationsTab() {
    this._addTimelineSection();

    const section = this._createSection('Animations');
    section.open = true;

    if (!this.animMixer) {
      const note = document.createElement('div');
      note.textContent = 'The animation mixer is not available.';
      note.classList.add('dbg-empty');
      section.appendChild(note);
      this.panel.appendChild(section);
      return;
    }

    const state = { files: [], playingUrl: null, filter: '' };

    const topRow = document.createElement('div');
    topRow.classList.add('dbg-row');
    const status = document.createElement('div');
    status.setAttribute('role', 'status');
    status.classList.add('dbg-status');
    const reloadButton = this._createButton('Reload', () => refresh(), 'quiet small');
    reloadButton.classList.add('dbg-fixed');
    topRow.append(status, reloadButton);
    section.appendChild(topRow);

    const setStatus = (text, kind = 'info') => {
      status.textContent = text;
      status.dataset.kind = kind;
    };

    const filterInput = document.createElement('input');
    filterInput.type = 'search';
    filterInput.placeholder = 'Filter animations …';
    filterInput.setAttribute('aria-label', 'Filter animations');
    section.appendChild(filterInput);

    const optionsRow = document.createElement('div');
    optionsRow.classList.add('dbg-row');
    const loopLabel = document.createElement('label');
    loopLabel.classList.add('dbg-check');
    const loopInput = document.createElement('input');
    loopInput.type = 'checkbox';
    loopLabel.append(loopInput, document.createTextNode('Loop'));
    const stopButton = this._createButton('Stop', () => {
      this.animMixer.stop();
      state.playingUrl = null;
      renderList();
      setStatus('Stopped.');
    });
    stopButton.classList.add('dbg-fixed', 'dbg-push');
    const pauseButton = this._createButton('Pause', () => {
      if (!this.animMixer.isPlayingExternal) {
        setStatus('No external animation is playing.');
        return;
      }
      this.animMixer.togglePause();
      setStatus(this.animMixer.isPaused ? 'Animation paused.' : 'Animation resumed.', 'ok');
    });
    pauseButton.classList.add('dbg-fixed');
    pauseButton.disabled = true;
    this._animationPauseButton = pauseButton;
    optionsRow.append(loopLabel, pauseButton, stopButton);
    section.appendChild(optionsRow);

    const list = document.createElement('div');
    list.classList.add('dbg-grid', 'dbg-scroll');
    section.appendChild(list);

    const play = async (url, type, label) => {
      try {
        setStatus(`Loading ${label} …`);
        if (type === 'mixamo') {
          await this.animMixer.playMixamo(url, loopInput.checked);
        } else {
          await this.animMixer.playVRMA(url, loopInput.checked);
        }
        state.playingUrl = url;
        renderList();
        setStatus(`Playing: ${label}${loopInput.checked ? ' (loop)' : ''}`, 'ok');
      } catch (err) {
        setStatus(`Could not play ${label}: ${err?.message ?? err}`, 'error');
      }
    };

    const renderList = () => {
      list.replaceChildren();
      const needle = state.filter.trim().toLowerCase();
      const files = state.files.filter((f) => f.file.toLowerCase().includes(needle));
      for (const entry of files) {
        const label = entry.file.replace(/\.[^.]+$/, '');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pose-btn';
        btn.classList.toggle('active', entry.url === state.playingUrl);
        btn.title = `${entry.file} (${entry.type === 'mixamo' ? 'FBX' : 'VRMA'})`;
        btn.textContent = `${label}  ·  ${entry.type === 'mixamo' ? 'FBX' : 'VRMA'}`;
        btn.dataset.cmd = label;
        btn.dataset.cmdGroup = 'Animation';
        btn.addEventListener('click', () => play(entry.url, entry.type, label));
        list.appendChild(btn);
      }
      if (!files.length && state.files.length) {
        const empty = document.createElement('div');
        empty.textContent = 'No animation matches the filter.';
        empty.classList.add('dbg-empty');
        list.appendChild(empty);
      }
    };

    const refresh = async () => {
      setStatus('Loading animations …');
      try {
        state.files = await this.animationLibrary.list();
        renderList();
        setStatus(`${state.files.length} animations found in client/src/animations`);
      } catch (err) {
        state.files = [];
        renderList();
        setStatus(err?.message ?? String(err), 'error');
      }
    };

    filterInput.addEventListener('input', () => {
      state.filter = filterInput.value;
      renderList();
    });

    // Manual path (any file relative to client/src/)
    const custom = document.createElement('details');
    custom.classList.add('dbg-group');
    const customSummary = document.createElement('summary');
    customSummary.textContent = 'Custom path';
    customSummary.classList.add('dbg-label');
    const urlInput = document.createElement('input');
    urlInput.type = 'text';
    urlInput.placeholder = 'animations/gesture_jump.fbx (relative to client/src/)';
    const typeSelect = document.createElement('select');
    typeSelect.innerHTML = '<option value="mixamo">Mixamo FBX</option><option value="vrma">VRMA</option>';
    const customPlay = this._createButton('Play custom path', () => {
      const value = urlInput.value.trim();
      if (value) play(`./src/${value}`, typeSelect.value, value);
    });
    custom.append(customSummary, urlInput, typeSelect, customPlay);
    section.appendChild(custom);

    this.panel.appendChild(section);
    renderList();
    refresh();
  },

  _addIdleSection() {
    const section = this._createSection('Idle Animation');

    const idleSelect = document.createElement('select');

    idleSelect.innerHTML = `
      <option value="idle_default.json">Natural Idle</option>
      <option value="idle_active.json">Active Idle</option>
    `;

    idleSelect.addEventListener('change', async () => {
      const pluginName = idleSelect.value;

      await this.idle.changePlugin(pluginName);

      idleStatus.textContent =
        `Current: ${this.idle.plugin?.name || pluginName} ` + `(v${this.idle.plugin?.version || '?'})`;
    });

    section.appendChild(idleSelect);

    const idleStatus = document.createElement('div');
    idleStatus.classList.add('dbg-readout');

    idleStatus.textContent =
      `Current: ${this.idle.plugin?.name || 'idle_default.json'} ` + `(v${this.idle.plugin?.version || '?'})`;

    section.appendChild(idleStatus);

    const stateSelect = document.createElement('select');

    stateSelect.innerHTML = `
      <option value="idle">Idle</option>
      <option value="listening">Listening</option>
      <option value="thinking">Thinking</option>
      <option value="talking">Talking</option>
    `;

    section.appendChild(stateSelect);

    const setStateBtn = this._createButton('Set State', () => {
      this.idle.setState(stateSelect.value);
    });

    section.appendChild(setStateBtn);

    this.panel.appendChild(section);
  },
};
