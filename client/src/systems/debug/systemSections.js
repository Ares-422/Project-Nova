// src/systems/debug/systemSections.js
// Debug panel: idle state, audio, subtitle and WebSocket sections.

import { CONFIG } from '../../../config/default.config.js';
import { logger } from './shared.js';

/** Methods of DebugSystem; `this` is the DebugSystem instance. */
export const systemSectionsMethods = {
  _addIdleStateSection() {
    const section = this._createSection('Idle State');

    const stateSelect = document.createElement('select');

    ['idle', 'listening', 'thinking', 'talking'].forEach((s) => {
      const opt = document.createElement('option');

      opt.value = s;
      opt.textContent = s.toUpperCase();

      stateSelect.appendChild(opt);
    });

    stateSelect.value = this.idle.activeState;

    stateSelect.addEventListener('change', (e) => {
      this.idle.setState(e.target.value);
    });

    section.appendChild(stateSelect);

    const lockDurationInput = document.createElement('input');

    lockDurationInput.type = 'number';
    lockDurationInput.placeholder = 'Lock duration (s)';
    lockDurationInput.value = this.idle.config.transitionLockDuration;

    lockDurationInput.addEventListener('change', (e) => {
      this.idle.setMovementLockDuration(parseFloat(e.target.value));
    });

    section.appendChild(lockDurationInput);

    this.panel.appendChild(section);
  },

  _addAudioSection() {
    const section = this._createSection('Audio Test');

    const urlInput = document.createElement('input');

    urlInput.type = 'text';
    urlInput.placeholder = 'Audio URL (relative to server)';

    section.appendChild(urlInput);

    const playBtn = this._createButton('Play Audio', async () => {
      if (urlInput.value) {
        const fullUrl = `${CONFIG.audio.baseUrl}/${urlInput.value}`;

        await this.audio.setupAudio(fullUrl);
        await this.audio.play();
      }
    });

    const stopBtn = this._createButton('Stop Audio', () => {
      this.audio.stop();
    });

    section.appendChild(this._row(playBtn, stopBtn));

    const rmsDisplay = document.createElement('div');
    rmsDisplay.classList.add('dbg-readout');

    rmsDisplay.textContent = 'RMS: --';

    section.appendChild(rmsDisplay);

    setInterval(() => {
      if (this.audio && this.audio.isPlaying) {
        const rms = this.audio.getRMS();

        rmsDisplay.textContent = `RMS: ${rms.toFixed(4)} | Playing: Yes`;
      } else {
        rmsDisplay.textContent = 'RMS: -- | Playing: No';
      }
    }, 100);

    this.panel.appendChild(section);
  },

  _addSubtitleSection() {
    const section = this._createSection('Subtitle Test');

    const textInput = document.createElement('input');

    textInput.type = 'text';
    textInput.placeholder = 'Subtitle text';

    section.appendChild(textInput);

    const durationInput = document.createElement('input');

    durationInput.type = 'number';
    durationInput.value = 3;
    durationInput.step = 0.5;

    section.appendChild(durationInput);

    const showBtn = this._createButton('Show Subtitle', () => {
      this.subtitles.showSubtitle(textInput.value, parseFloat(durationInput.value), 'word');
    });

    const toggleSubBtn = this._createButton('Toggle Subtitles', () => {
      const newState = !this.subtitles.enabled;

      this.subtitles.setEnabled(newState);

      toggleSubBtn.textContent = newState ? 'Subtitles ON' : 'Subtitles OFF';
    });

    section.appendChild(this._row(showBtn, toggleSubBtn));

    this.panel.appendChild(section);
  },

  _addWebSocketSection() {
    const section = this._createSection('WebSocket');

    const statusDiv = document.createElement('div');
    statusDiv.classList.add('dbg-readout');

    section.appendChild(statusDiv);

    const connectMainBtn = this._createButton('Connect Main WS', () => {
      this.ws.connect('main', CONFIG.ws.main, (event) => {
        logger.info('Main WS message', event.data);
      });
    });

    const sendTestBtn = this._createButton('Send Test (main)', () => {
      this.ws.send('main', {
        type: 'ping',
        timestamp: Date.now(),
      });
    });

    section.appendChild(this._row(connectMainBtn, sendTestBtn));

    this.panel.appendChild(section);

    setInterval(() => {
      const mainState = this.ws.getConnectionState('main');

      statusDiv.innerHTML = `Main: ${mainState}`;
    }, 1000);
  },
};
