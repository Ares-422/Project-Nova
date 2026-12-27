// src/managers/ExpressionManager.js

import { CONFIG } from '../../config/default.config.js';
import { createLogger, clamp } from '../utils/helpers.js';

const logger = createLogger('ExpressionManager', CONFIG.debug.logLevel);

export class ExpressionManager {
  constructor(vrmController) {
    this.vrm = vrmController;
    this.currentExpression = 'neutral';
    this.currentEmotion = null;
    this.intensity = 1.0;
    this._expressionMap = new Map();
    this._lastSetTime = 0;
    this._emotionResetToken = 0;
    this._blendToken = 0;
  }

  init() {
    if (!this.vrm.isLoaded) {
      logger.warn('VRM not loaded yet, expression manager will be limited');
    }
    this._buildExpressionMap();
  }

  _buildExpressionMap() {
    if (!this.vrm.expressionManager) return;

    const allExpr = [...CONFIG.expressions.all, ...CONFIG.expressions.lipSyncVisemes];
    for (const expr of allExpr) {
      if (this.vrm.expressionManager.getExpression(expr)) {
        this._expressionMap.set(expr, true);
      }
    }

    logger.debug(`Found ${this._expressionMap.size} expressions`);
  }

  setExpression(expr, intensity = 1.0) {
    if (!this.vrm.expressionManager) return false;

    this._emotionResetToken++;
    const val = clamp(intensity, 0, 1);
    const success = this.vrm.setExpression(expr, val);

    if (success) {
      this.currentExpression = expr;
      this.intensity = val;
      this._lastSetTime = performance.now();
      logger.debug(`Expression set: ${expr} = ${val}`);
    }

    return success;
  }

  setExpressionValue(expr, value) {
    return this.setExpression(expr, value);
  }

  setExclusiveExpression(expr, intensity = 1.0) {
    if (!this.vrm.expressionManager) return false;

    for (const name of CONFIG.expressions.all) {
      if (name !== expr) this.vrm.setExpression(name, 0);
    }
    return this.setExpression(expr, intensity);
  }

  getExpressionValue(expr) {
    return this.vrm.getExpressionValue(expr);
  }

  getExpressionValues() {
    return Object.fromEntries(
      this.getAvailableExpressions().map((expr) => [expr, this.getExpressionValue(expr)]),
    );
  }

  setEmotion(emotion, intensity = 1.0) {
    if (CONFIG.expressions.all.includes(emotion)) {
      for (const e of CONFIG.expressions.all) {
        if (e !== emotion && e !== 'neutral') {
          this.vrm.setExpression(e, 0);
        }
      }
      return this.setExpression(emotion, intensity);
    }

    logger.warn(`Emotion "${emotion}" is not a valid expression`);
    return false;
  }

  /**
   * Manifest blending (see planning item 4): mixes the baseline values of an
   * animation (manifest.FacialExpressions) with the expression/intensity
   * supplied by the LLM. The key matching the expression is raised toward
   * 1.0, all other keys are damped toward 0.0.
   *
   * final[key] = key===expression ? base + (1-base)*boost : base*(1-boost)
   */
  applyManifestBlend(facialExpressions, expression, intensity = 0.5) {
    if (!facialExpressions) return;
    const boost = clamp(intensity ?? 0.5, 0, 1);

    for (const key of CONFIG.expressions.all) {
      const baseValue = clamp(facialExpressions[key] ?? 0, 0, 1);
      const final = key === expression ? baseValue + (1 - baseValue) * boost : baseValue * (1 - boost);
      this.setExpression(key, final);
    }
    logger.debug(`Manifest blend applied (expression=${expression}, boost=${boost})`);
  }

  /**
   * Static mouth-shape baseline from manifest.VokalExpressions. Set ONLY
   * when the animation runs WITHOUT accompanying audio - as soon as audio
   * plays, the audio-driven LipSync (LipSyncManager) takes over.
   */
  applyVokalBaseline(vokalExpressions) {
    if (!vokalExpressions) return;
    for (const key of CONFIG.expressions.lipSyncVisemes) {
      const value = clamp(vokalExpressions[key] ?? 0, 0, 1);
      this.setExpression(key, value);
    }
    logger.debug('VokalExpressions baseline set (no audio_path present)');
  }

  /**
   * Emotion ducking while speaking. Expressions such as happy/angry/surprised
   * carry their own mouth shapes, which stack on top of the lip-sync visemes
   * and distort the mouth. LipSyncManager calls this every frame with the
   * current mouth opening (0..1); each emotion is scaled by
   * (1 - duck[emotion] * mouthOpen).
   *
   * Non-destructive: the "wanted" value is remembered. When another part of
   * the app sets or animates an emotion in the meantime (the current value no
   * longer matches what was written here), that new value becomes the wanted one.
   *
   * @param {number} mouthOpen - current mouth opening, 0..1
   * @param {Object<string, number>} duckMap - duck strength per emotion, 0..1
   */
  applySpeechDuck(mouthOpen, duckMap = {}) {
    if (!this.vrm.expressionManager) return;
    if (!this._duck) this._duck = new Map(); // name -> { wanted, written }

    for (const name of CONFIG.expressions.all) {
      const strength = duckMap[name] ?? 0;
      if (strength <= 0 || !this.hasExpression(name)) continue;

      const current = this.vrm.getExpressionValue(name);
      let state = this._duck.get(name);
      if (!state) {
        state = { wanted: current, written: current };
        this._duck.set(name, state);
      } else if (Math.abs(current - state.written) > 1e-4) {
        state.wanted = current; // changed elsewhere -> new wanted value
      }

      const target = state.wanted * (1 - clamp(strength * mouthOpen, 0, 1));
      if (Math.abs(target - current) > 1e-5) this.vrm.setExpression(name, target);
      state.written = target;
    }
  }

  reset() {
    this._duck?.clear();
    this._emotionResetToken++;
    this.vrm.resetExpressions();
    this.currentExpression = 'neutral';
    this.currentEmotion = null;
    this.intensity = 1.0;
    logger.debug('Expressions reset');
  }

  resetToExpression(expr = 'neutral', intensity = 1.0) {
    this._emotionResetToken++;
    return this.setExclusiveExpression(expr, intensity);
  }

  resetSmooth(durationSec = CONFIG.expressions.resetTransitionSeconds ?? 2.0) {
    this._emotionResetToken++;
    const names = this.getAvailableExpressions();
    const startValues = new Map(names.map((name) => [name, this.getExpressionValue(name)]));
    const startTime = performance.now();
    const durationMs = Math.max(0, durationSec * 1000);

    if (durationMs === 0) {
      this.reset();
      return;
    }

    const animate = (now) => {
      const t = Math.min(1, (now - startTime) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      for (const name of names) {
        const start = startValues.get(name) ?? 0;
        this.vrm.setExpression(name, start * (1 - eased));
      }

      if (t < 1) {
        requestAnimationFrame(animate);
      } else {
        this.currentExpression = 'neutral';
        this.currentEmotion = null;
        this.intensity = 1.0;
        logger.debug('Expressions smoothly reset');
      }
    };

    requestAnimationFrame(animate);
  }

  getCurrentExpression() {
    return { name: this.currentExpression, intensity: this.intensity };
  }

  getAvailableExpressions() {
    return this.vrm.getAvailableExpressions();
  }

  hasExpression(name) {
    return this._expressionMap.has(name);
  }

  createTemporaryExpression(name, intensity, durationMs) {
    if (!this.hasExpression(name)) return null;

    const originalValue = this.vrm.getExpressionValue(name);
    this.setExpression(name, intensity);

    setTimeout(() => {
      this.setExpression(name, originalValue);
    }, durationMs);

    return {
      name,
      durationMs,
      intensity,
      reset: () => this.setExpression(name, originalValue),
    };
  }

  /**
   * @param {boolean} autoReset - When true (default) the expression fades
   *   back to neutral automatically after a short hold (see
   *   _scheduleEmotionReset - intended for short, one-off reactions like
   *   TouchInteractionManager). When false the expression stays until it is
   *   explicitly set again - required for the script timeline from the new
   *   tag format (app.js#_handleStartAnimation): an [EXPRESSION:...] tag
   *   applies until the NEXT tag, which can easily be several seconds - an
   *   automatic reset after 1.2s would yank it back to neutral mid-sentence.
   */
  blendToExpression(targetExpr, durationSec = 0.5, targetIntensity = 1.0, autoReset = true) {
    if (!this.vrm.expressionManager) return;

    const blendToken = ++this._blendToken;
    const names = CONFIG.expressions.all;
    const startValues = new Map(names.map((name) => [name, this.vrm.getExpressionValue(name)]));
    const startTime = performance.now();
    const expr = targetExpr;
    const emotionExpressions = CONFIG.expressions.all.filter((e) => e !== 'neutral');

    const animate = (now) => {
      if (blendToken !== this._blendToken) return;
      const t = Math.min(1, (now - startTime) / (durationSec * 1000));
      const eased = t * t * (3 - 2 * t);

      for (const name of names) {
        const start = startValues.get(name) ?? 0;
        const target = name === expr ? targetIntensity : 0;
        this.vrm.setExpression(name, start + (target - start) * eased);
      }
      this.currentExpression = expr;
      this.intensity = targetIntensity;

      if (t < 1) {
        requestAnimationFrame(animate);
      } else if (autoReset && emotionExpressions.includes(expr) && targetIntensity > 0) {
        this._scheduleEmotionReset();
      } else {
        for (const name of emotionExpressions) {
          if (name !== expr) this.vrm.setExpression(name, 0);
        }
      }
    };

    requestAnimationFrame(animate);
  }

  /**
   * Holds an emotion briefly, then fades gently back to neutral. Previously
   * this method was missing entirely even though blendToExpression() calls
   * it (dead code, never triggered because blendToExpression() was not used
   * anywhere - now it matters because the touch reactions
   * (TouchInteractionManager) actually use blendToExpression() for the first time).
   */
  _scheduleEmotionReset(holdMs = 1200, fadeSec = 0.6) {
    const expr = this.currentExpression;
    const token = this._emotionResetToken;
    setTimeout(() => {
      // Only reset if nothing else was set in the meantime.
      if (this.currentExpression === expr && this._emotionResetToken === token) {
        this.blendToExpression('neutral', fadeSec, 1.0);
      }
    }, holdMs);
  }

  dispose() {
    this.reset();
    this._expressionMap.clear();
    logger.info('ExpressionManager disposed');
  }
}
