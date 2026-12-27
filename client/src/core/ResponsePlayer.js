// src/core/ResponsePlayer.js
//
// Plays a complete server response ("start_animation" message):
// audio, subtitles, expressions and gestures following the script timeline.
// Extracted from app.js (previously _handleStartAnimation, ~150 lines).
//
// Message format (see server/chat_server/core.py#generate_and_play):
//
//   @typedef {Object} StartAnimationMessage
//   @property {'start_animation'} type
//   @property {string}  [audio_path]       relative to CONFIG.audio.baseUrl
//   @property {string}  [audio_text]       tag-free spoken text (subtitles)
//   @property {number}  [audio_duration]   seconds (fallback if the audio reports none)
//   @property {string}  [expression]       start expression
//   @property {string}  [emotion]          TTS side ONLY, not visualised here
//   @property {number}  [emotion_intensity]
//   @property {ScriptEntry[]} [script]
//
//   @typedef {Object} ScriptEntry
//   @property {'expression'|'animation'|'motion'|'vfx'|'custom'} type
//   @property {string} name
//   @property {number} [at_seconds]        time relative to the audio start
//   @property {number} [intensity]         expression only
//   @property {Object} [manifest]          animation only (manifest from the animation server)
//   @property {boolean} [enabled]          motion only: true = switch on, false = switch off
//   @property {'clip'|'sequence'} [kind]   custom only: type of the custom timeline animation (name = its display name)

import { CONFIG } from '../../config/default.config.js';
import { createLogger } from '../utils/helpers.js';
import { stripTags } from '../utils/textTags.js';

const logger = createLogger('ResponsePlayer', CONFIG.debug.logLevel);

export class ResponsePlayer {
  /**
   * @param {Object} deps
   * @param {import('../managers/ExpressionManager.js').ExpressionManager} deps.expressionManager
   * @param {import('../managers/AudioManager.js').AudioManager} deps.audioManager
   * @param {import('../managers/IdleAnimationManager.js').IdleAnimationManager} deps.idleAnimationManager
   * @param {import('./MovementController.js').MovementController} deps.animationMixer
   * @param {import('../managers/SubtitleManager.js').SubtitleManager} deps.subtitleManager
   * @param {() => void} [deps.onBeforeStart] e.g. stop a running random idle clip
   * @param {() => (import('./MotionBlockController.js').MotionBlockController|null)} [deps.getMotionBlocks]
   *   returns the MotionBlockController (only available after the DebugSystem)
   * @param {() => (import('./CustomAnimationRunner.js').CustomAnimationRunner|null)} [deps.getCustomAnimations]
   *   returns the runner for [CUSTOM:...] events (only available after the DebugSystem)
   */
  constructor({
    expressionManager,
    audioManager,
    idleAnimationManager,
    animationMixer,
    subtitleManager,
    onBeforeStart = null,
    getMotionBlocks = () => null,
    getCustomAnimations = () => null,
    getVfxControllers = () => ({}),
  }) {
    this.expression = expressionManager;
    this.audio = audioManager;
    this.idle = idleAnimationManager;
    this.mixer = animationMixer;
    this.subtitles = subtitleManager;
    this.onBeforeStart = onBeforeStart;
    this.getMotionBlocks = getMotionBlocks;
    this.getCustomAnimations = getCustomAnimations;
    this.getVfxControllers = getVfxControllers;

    // [MOTION:...] events (toggle). Deliberately NOT driven by setTimeout, but
    // checked every frame against the real audio position (update()): this keeps
    // them lip-synced - even with load delay, pause or blocked autoplay.
    this._motionQueue = [];
    this._activeMotions = new Set();

    // Timer handles of the running script timeline - must be cancelled when a
    // new/interrupted response arrives, otherwise old timers still fire in the
    // middle of the new response.
    this._scriptTimers = [];
    this._unlockTimer = null;

    // Each response gets a number. After every await we check whether it is
    // still current - otherwise two responses arriving in quick succession
    // would run in parallel (doubled audio, mixed expressions).
    this._requestId = 0;
  }

  /** @param {StartAnimationMessage} msg */
  async handleStartAnimation(msg) {
    const id = ++this._requestId;
    const isStale = () => id !== this._requestId;

    const {
      audio_path,
      audio_text,
      audio_duration,
      expression,
      emotion,
      emotion_intensity,
      script = [],
    } = msg;

    logger.info(`Starting animation: ${audio_path || 'no audio'} (${script.length} script event(s))`);

    // Any new activity takes priority over a running random idle clip
    // AND over the timer timeline of an interrupted previous response.
    this.onBeforeStart?.();
    this.clearScriptTimers();
    this.resetMotions(); // fade out motions of the previous response
    this.stopResponseVfx();

    // emotion/emotion_intensity are PURELY TTS-side (different vocabulary than the
    // visual expressions). Only logged for information, otherwise it would work
    // against the EXPRESSION timeline.
    if (emotion) {
      logger.debug(`TTS emotion (audio only, no visual effect): ${emotion} @ ${emotion_intensity ?? 1.0}`);
    }

    // Set the start expression immediately, before the audio has loaded.
    let activeExpression = expression || 'neutral';
    let activeIntensity = 1.0;
    if (activeExpression !== 'neutral') {
      this.expression.setExpression(activeExpression, activeIntensity);
    }

    // audio_text already arrives tag-free from the server; stripTags is only a
    // safety net for the subtitle display.
    const cleanText = stripTags(audio_text || '');

    const runExpressionEvent = (entry) => {
      activeExpression = entry.name;
      activeIntensity = entry.intensity ?? 1.0;
      // Smooth transition instead of a hard cut; autoReset=false: stays in effect
      // until the next tag or until the audio ends.
      this.expression.blendToExpression(
        entry.name,
        CONFIG.expressions.transitionSeconds,
        activeIntensity,
        false,
      );
    };

    const runMotionEvent = (entry) => {
      const blocks = this.getMotionBlocks();
      if (!blocks) return;
      const on = entry.enabled !== false;
      blocks.setActive(entry.name, on);
      if (on) this._activeMotions.add(entry.name);
      else this._activeMotions.delete(entry.name);
      logger.debug(`MOTION ${entry.name} -> ${on ? 'on' : 'off'}`);
    };

    const runCustomEvent = async (entry) => {
      const started = await this.getCustomAnimations()?.play(entry.kind, entry.name);
      if (!started)
        logger.warn(`Custom animation '${entry.name}' (${entry.kind || '?'}) not found - skipped.`);
    };

    const runAnimationEvent = async (entry) => {
      if (!entry.manifest) {
        logger.warn(`Animation '${entry.name}' received no manifest from the server - skipped.`);
        return;
      }
      // Manifest blending with the CURRENTLY active expression.
      this.expression.applyManifestBlend(entry.manifest.FacialExpressions, activeExpression, activeIntensity);
      if (!audio_path) {
        // No audio -> static mouth shape from the manifest. With audio, the
        // audio-based LipSync takes over.
        this.expression.applyVokalBaseline(entry.manifest.VokalExpressions);
      }
      await this.playManifest(entry.manifest);
    };

    const runVfxEvent = async (entry) => {
      const { scene, particle, avatar } = this.getVfxControllers();
      if (entry.system === 'scene') scene?.play(entry.name);
      else if (entry.system === 'particle') particle?.play(entry.name);
      else if (entry.system === 'avatar') await avatar?.play(entry.name);
      else logger.warn(`VFX event with unknown system '${entry.system}' - skipped.`);
    };

    if (!audio_path) {
      // Without audio the script has no time base -> sequential and immediate.
      this.audio.stop();
      for (const entry of script) {
        if (isStale()) return;
        if (entry.type === 'expression') runExpressionEvent(entry);
        else if (entry.type === 'animation') await runAnimationEvent(entry);
        else if (entry.type === 'vfx') await runVfxEvent(entry);
        else if (entry.type === 'motion') runMotionEvent(entry);
        else if (entry.type === 'custom') await runCustomEvent(entry);
      }
      this.stopResponseVfx();
      return;
    }

    const audioUrl = `${CONFIG.audio.baseUrl}/${audio_path.replace(/\\/g, '/')}`;
    let ready;
    try {
      ready = await this.audio.setupAudio(audioUrl);
    } catch (err) {
      logger.error('Failed to load audio', err);
      if (!isStale()) this.idle.setState('idle');
      return;
    }
    if (!ready || isStale()) return; // superseded by a newer response

    const subtitleDuration = this.audio.getDuration() || audio_duration;
    if (cleanText && subtitleDuration) {
      // Subtitles follow the real audio position (update() every frame).
      this.subtitles.showSubtitle(cleanText, subtitleDuration, 'word', {
        getTime: () => this.audio.getCurrentTime(),
      });
    }

    // Listen before play() so that even a very short audio ends cleanly.
    this.audio.onEnded(() => {
      if (isStale()) return;
      this.idle.setState('idle');
      this.expression.setExpression('neutral');
      this.subtitles.hide();
      this.clearScriptTimers();
      this.resetMotions();
      this.stopResponseVfx();
      logger.debug('Audio ended, returning to idle');
    });

    await this.audio.play(); // false = Autoplay blockiert; starts on the next gesture
    if (isStale()) return;
    this.idle.setState('talking');

    // Script timeline relative to the audio start (at_seconds arrives ready-made from the server).
    this._motionQueue = script
      .filter((e) => e.type === 'motion')
      .map((e) => ({ entry: e, at: Math.max(0, Number(e.at_seconds) || 0) }))
      .sort((a, b) => a.at - b.at);
    this._runMotionEvent = runMotionEvent;
    this._motionRequestId = id;
    this.update();

    for (const entry of script) {
      if (entry.type === 'motion') continue; // handled via update()
      const delayMs = Math.max(0, (entry.at_seconds || 0) * 1000);
      const timer = setTimeout(() => {
        if (isStale()) return;
        if (entry.type === 'expression') runExpressionEvent(entry);
        else if (entry.type === 'animation') runAnimationEvent(entry);
        else if (entry.type === 'vfx') runVfxEvent(entry);
        else if (entry.type === 'custom') runCustomEvent(entry);
      }, delayMs);
      this._scriptTimers.push(timer);
    }
  }

  /**
   * Call every frame (app._update): fires due MOTION events based on the
   * real audio position. If playback jumps (e.g. after blocked autoplay),
   * missed events run through in order so that the final toggle state (on/off)
   * is correct.
   */
  update() {
    if (this._motionQueue.length === 0) return;
    if (this._motionRequestId !== this._requestId) {
      this._motionQueue = [];
      return;
    }
    if (!this.audio.isPlaying) return; // trigger nothing before start / while paused
    const t = this.audio.getCurrentTime();
    while (this._motionQueue.length && this._motionQueue[0].at <= t) {
      this._runMotionEvent(this._motionQueue.shift().entry);
    }
  }

  /** Smoothly switches off all motions activated via [MOTION:...] and stops endless custom animations. */
  resetMotions() {
    this._motionQueue = [];
    const blocks = this.getMotionBlocks();
    if (blocks) for (const name of this._activeMotions) blocks.setActive(name, false);
    this._activeMotions.clear();
    this.getCustomAnimations()?.stopOwned();
  }

  stopResponseVfx() {
    const { scene, particle, avatar } = this.getVfxControllers();
    scene?.stopAll();
    particle?.stopAll();
    avatar?.stopAll();
  }

  /** Cancels all pending script timers. */
  clearScriptTimers() {
    for (const timer of this._scriptTimers) clearTimeout(timer);
    this._scriptTimers = [];
  }

  /**
   * Plays an animation based on its manifest (LLM-chosen
   * gesture_/emotion_ animation OR an autonomously picked idle_ clip).
   * The path is local to the client - no network request during playback.
   *
   * @param {Object} manifest
   * @param {{ loop?: boolean }} [options] loop: endless clip (default: name starts with 'idle_')
   * @returns {Promise<boolean>} true if the animation was started
   */
  async playManifest(manifest, { loop = undefined } = {}) {
    if (!manifest || !manifest.AnimationPath) {
      logger.warn('Received animation manifest without AnimationPath - skipping.');
      return false;
    }

    const isLoop = loop ?? !!manifest.name?.startsWith('idle_');
    const localUrl = `./src/${manifest.AnimationPath}`;
    const ext = (manifest.AnimationPath.split('.').pop() || '').toLowerCase();

    this.idle.movementLocked = true;
    clearTimeout(this._unlockTimer);

    try {
      const duration =
        ext === 'vrma'
          ? await this.mixer.playVRMA(localUrl, isLoop)
          : await this.mixer.playMixamo(localUrl, isLoop);

      if (!isLoop) {
        // Time the unlock locally via the real clip length instead of overwriting
        // the shared onFinished() single slot (race with animations that follow
        // each other quickly).
        const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 1.0;
        this._unlockTimer = setTimeout(
          () => {
            this.idle.movementLocked = false;
          },
          safeDuration * 1000 + 500,
        );
      }
      return true;
    } catch (err) {
      logger.error(`Animation '${manifest.name}' could not be played`, err);
      this.idle.movementLocked = false;
      return false;
    }
  }

  dispose() {
    this._requestId++; // discard running responses
    this.clearScriptTimers();
    this.resetMotions();
    clearTimeout(this._unlockTimer);
  }
}
