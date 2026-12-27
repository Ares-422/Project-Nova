// src/core/IdleClipScheduler.js
//
// Random idle clips (idle_*.vrma/fbx) during idle time. The catalog is fetched
// once from the animation server; after that the selection runs fully offline.
// Extracted from app.js.

import { CONFIG } from '../../config/default.config.js';
import { createLogger } from '../utils/helpers.js';

const logger = createLogger('IdleClipScheduler', CONFIG.debug.logLevel);

export class IdleClipScheduler {
  /**
   * @param {import('./ResponsePlayer.js').ResponsePlayer} responsePlayer
   * @param {import('../managers/IdleAnimationManager.js').IdleAnimationManager} idleAnimationManager
   * @param {import('./MovementController.js').MovementController} animationMixer
   */
  constructor(responsePlayer, idleAnimationManager, animationMixer) {
    this.player = responsePlayer;
    this.idle = idleAnimationManager;
    this.mixer = animationMixer;

    this.catalog = [];
    this.elapsed = 0;
    this.threshold = 0;
    this.activeClip = null;
    this._stopTimer = null;
  }

  /** Loads the idle_ catalog (manifests) once from the animation server. */
  async loadCatalog() {
    try {
      const res = await fetch(`${CONFIG.animationServer.baseUrl}/animations/list`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const items = data.animations || [];
      this.catalog = items
        .filter((item) => item && item.manifest && String(item.name || '').startsWith('idle_'))
        // idle_generic is the permanent base animation - not additionally in the pool.
        .filter((item) => item.name !== 'idle_generic')
        .map((item) => item.manifest);
      logger.info(`Idle catalog loaded: ${this.catalog.length} animation(s).`);
    } catch (err) {
      logger.warn('Idle catalog could not be loaded - random idle animations disabled.', err);
      this.catalog = [];
    }
    this._resetTimer();
  }

  _resetTimer() {
    const { idleClipMinDelaySeconds: min, idleClipMaxDelaySeconds: max } = CONFIG.animationServer;
    this.threshold = min + Math.random() * Math.max(0, max - min);
    this.elapsed = 0;
  }

  /** Call once per frame. */
  update(deltaTime) {
    if (!this.catalog.length || this.activeClip) return;

    if (this.idle.activeState !== 'idle') {
      this.elapsed = 0; // timer paused outside of 'idle'
      return;
    }

    this.elapsed += deltaTime;
    if (this.elapsed >= this.threshold) {
      this.elapsed = 0;
      this.playRandom();
    }
  }

  async playRandom() {
    if (!this.catalog.length || this.activeClip) return;
    if (this.idle.activeState !== 'idle') return; // safety check

    const manifest = this.catalog[Math.floor(Math.random() * this.catalog.length)];
    logger.debug(`Random idle clip chosen: ${manifest.name}`);
    this.activeClip = manifest.name;

    const started = await this.player.playManifest(manifest, { loop: true });
    if (!started) {
      this.activeClip = null;
      return;
    }
    // The timer is cleared on every stop - otherwise an old timer could
    // terminate a clip started later prematurely.
    clearTimeout(this._stopTimer);
    this._stopTimer = setTimeout(() => this.stop(), CONFIG.animationServer.idleClipPlaybackSeconds * 1000);
  }

  stop() {
    clearTimeout(this._stopTimer);
    this._stopTimer = null;
    if (!this.activeClip) return;
    this.mixer.stop(0.4);
    this.activeClip = null;
    this.idle.movementLocked = false;
    this._resetTimer();
  }

  dispose() {
    clearTimeout(this._stopTimer);
  }
}
