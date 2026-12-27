// src/managers/SubtitleManager.js

import { CONFIG } from '../../config/default.config.js';
import { createLogger } from '../utils/helpers.js';

const logger = createLogger('SubtitleManager', CONFIG.debug.logLevel);

export class SubtitleManager {
  constructor(containerId = null) {
    this.containerId = containerId || CONFIG.subtitle.containerId;
    this.container = null;
    this.enabled = true;
    this.currentTimeout = null;
    this.clearTimeoutId = null;
    this.currentSpans = [];
    this.config = { ...CONFIG.subtitle };
  }

  init() {
    this.container = document.getElementById(this.containerId);

    if (!this.container) {
      logger.warn(`Subtitle container #${this.containerId} not found, creating`);
      this.container = document.createElement('div');
      this.container.id = this.containerId;
      document.body.appendChild(this.container);
    }

    this.applyConfig(this.config);
    logger.info('SubtitleManager initialized');
  }

  applyConfig(config) {
    if (!this.container) return;

    Object.assign(this.config, config);

    this.container.style.position = 'absolute';
    this.container.style.bottom = this.config.bottom;
    this.container.style.left = this.config.sideMargin;
    this.container.style.right = this.config.sideMargin;
    this.container.style.fontFamily = this.config.fontFamily;
    this.container.style.fontSize = this.config.fontSize;
    this.container.style.fontWeight = this.config.fontWeight;
    this.container.style.color = this.config.color;
    this.container.style.webkitTextStroke = `${this.config.strokeWidth} ${this.config.strokeColor}`;
    this.container.style.textShadow = this.config.textShadow;
    this.container.style.letterSpacing = this.config.letterSpacing;
    this.container.style.textAlign = 'center';
    this.container.style.pointerEvents = 'none';
    this.container.style.zIndex = '10';
    this.container.style.transition = 'opacity 0.3s ease-in-out';
    if (!this.container.classList.contains('visible')) {
      this.container.style.opacity = '0';
    }
  }

  setEnabled(enabled) {
    this.enabled = enabled;

    if (!enabled) {
      this.hide();
    }
  }

  showSubtitle(text, totalDurationSeconds, mode = null) {
    if (!this.enabled) return;
    if (!this.container) this.init();

    this.clear();
    if (this.clearTimeoutId) {
      clearTimeout(this.clearTimeoutId);
      this.clearTimeoutId = null;
    }

    const actualMode = mode || this.config.defaultMode || 'word';
    const segments = actualMode === 'letter' ? [...text] : text.split(/\s+/).filter(Boolean);
    const safeDuration =
      Number.isFinite(totalDurationSeconds) && totalDurationSeconds > 0 ? totalDurationSeconds : 4;
    const delay = (safeDuration * 1000 * 0.7) / Math.max(segments.length, 1);

    this.container.classList.add('visible');
    this.container.style.opacity = '1';

    for (let i = 0; i < segments.length; i++) {
      const segment = segments[i];
      const span = document.createElement('span');
      span.style.opacity = '0';
      span.style.transition = 'opacity 0.3s ease';
      span.textContent = actualMode === 'word' ? segment + ' ' : segment;
      this.container.appendChild(span);
      this.currentSpans.push(span);

      setTimeout(() => {
        if (span) span.style.opacity = '1';
      }, i * delay);
    }

    if (this.currentTimeout) {
      clearTimeout(this.currentTimeout);
    }

    this.currentTimeout = setTimeout(
      () => {
        this.hide();
      },
      safeDuration * 1000 + 400,
    );

    logger.debug(`Showing subtitle: "${text.substring(0, 50)}..." for ${safeDuration}s`);
  }

  hide() {
    if (this.container) {
      this.container.classList.remove('visible');
      this.container.style.opacity = '0';
    }

    if (this.currentTimeout) {
      clearTimeout(this.currentTimeout);
      this.currentTimeout = null;
    }

    if (this.clearTimeoutId) {
      clearTimeout(this.clearTimeoutId);
    }
    this.clearTimeoutId = setTimeout(() => {
      this.clear();
      this.clearTimeoutId = null;
    }, 350);
  }

  clear() {
    if (this.container) {
      this.container.innerHTML = '';
    }
    this.currentSpans = [];
  }

  updateText(text) {
    if (!this.container) return;

    // For real-time streaming updates
    this.container.textContent = text;
  }

  dispose() {
    this.hide();
    this.clear();
    logger.info('SubtitleManager disposed');
  }
}
