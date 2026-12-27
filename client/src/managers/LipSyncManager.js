// src/managers/LipSyncManager.js

import { CONFIG } from '../../config/default.config.js';
import { createLogger, clamp } from '../utils/helpers.js';

const logger = createLogger('LipSyncManager', CONFIG.debug.logLevel);

// Defaults for every tunable value. CONFIG.audio.lipSync overrides them, so an
// older config file without the newer keys keeps working.
const DEFAULTS = {
  enabled: true,
  // Level detection
  ampThreshold: 0.005, // RMS above which the mouth opens (gate open)
  gateCloseRatio: 0.6, // gate closes below ampThreshold * ratio (hysteresis, no flicker)
  ampScale: 0.8, // fixed gain, only used when autoGain is off
  autoGain: true, // normalise to the recent peak so quiet and loud voices look alike
  minReferenceRms: 0.06, // lower bound of the reference level (avoids amplifying noise)
  peakDecaySec: 3.0, // how slowly the peak tracker forgets loud passages
  // Timing (time based, independent of the frame rate)
  attackSec: 0.045, // time constant when the mouth opens
  releaseSec: 0.12, // time constant when the mouth closes
  centroidSmoothSec: 0.06, // smoothing of the vowel-selecting spectral centroid
  cueBlend: 0.2, // timed cues: share of the way to the target shape per 1/60 s
  // Mouth shape
  aaShare: 0.45, // share of the opening that goes to "aa"; the rest goes to the vowel pair
  maxTotal: 1.0, // sum of all visemes never exceeds this (prevents distorted mouths)
  visemeCaps: { aa: 0.7, ee: 0.5, ih: 0.5, oh: 0.7, ou: 0.6 },
  fallbackCap: 0.7, // cap for the single mouth expression used when no visemes exist
  centroidThresholds: { wide: 0.75, ih: 0.5, oh: 0.25 },
  // Emotion ducking while speaking (see ExpressionManager.applySpeechDuck).
  // Emotions such as happy/angry/surprised contain their own mouth shapes that
  // stack with the visemes. 0 = untouched, 1 = fully suppressed at full mouth opening.
  emotionDuck: { happy: 0.5, angry: 0.5, sad: 0.4, relaxed: 0.3, surprised: 0.6 },
};

export class LipSyncManager {
  constructor(expressionManager, audioManager) {
    this.expressionManager = expressionManager;
    this.audioManager = audioManager;
    this.prevValues = {
      aa: 0,
      ee: 0,
      ih: 0,
      oh: 0,
      ou: 0,
    };
    this.config = LipSyncManager._mergeConfig(DEFAULTS, CONFIG.audio?.lipSync);
    this._availableVisemes = null;
    this._fallbackMouthExpression = null;
    this.enabled = true;
    this._lastRMS = 0;
    this._lastTime = null;
    this._peak = 0;
    this._gateOpen = false;
    this._centroid = 0.5;
    this._cues = [];
  }

  /**
   * Timed mouth shapes from the server (Rhubarb) for the current audio.
   * An empty list means: derive the mouth shapes from the audio signal.
   * @param {{start: number, end: number, visemes: Object<string, number>}[]} [cues]
   */
  setCueTimeline(cues) {
    this._cues = (Array.isArray(cues) ? cues : [])
      .filter((c) => Number.isFinite(c?.start) && Number.isFinite(c?.end) && c.end > c.start)
      .sort((a, b) => a.start - b.start);
  }

  static _mergeConfig(base, override = {}) {
    const out = { ...base, ...override };
    for (const key of ['visemeCaps', 'centroidThresholds', 'emotionDuck']) {
      out[key] = { ...base[key], ...(override?.[key] || {}) };
    }
    return out;
  }

  resetVisemeCache() {
    this._availableVisemes = null;
    this._fallbackMouthExpression = null;
  }

  _getAvailableVisemes() {
    if (this._availableVisemes !== null) return this._availableVisemes;

    const em = this.expressionManager;
    if (!em || !em.vrm.expressionManager) return [];

    const available = [];
    for (const viseme of CONFIG.expressions.lipSyncVisemes) {
      if (em.hasExpression(viseme)) {
        available.push(viseme);
      }
    }

    this._availableVisemes = available;

    if (available.length === 0) {
      const fallbacks = ['aa', 'oh', 'ou', 'surprised'];
      for (const fb of fallbacks) {
        if (em.hasExpression(fb)) {
          this._fallbackMouthExpression = fb;
          break;
        }
      }
    }

    return this._availableVisemes;
  }

  /** Time-based exponential smoothing with a fast attack and a slower release. */
  _smooth(prev, target, dt) {
    const tau = target > prev ? this.config.attackSec : this.config.releaseSec;
    const alpha = 1 - Math.exp(-dt / Math.max(tau, 1e-3));
    return prev + (target - prev) * alpha;
  }

  /**
   * Mouth opening 0..1 from the RMS level: gate with hysteresis plus
   * normalisation to the recent peak (auto gain).
   */
  _computeLevel(rms, dt) {
    const c = this.config;
    this._peak = Math.max(rms, this._peak * Math.exp(-dt / Math.max(c.peakDecaySec, 0.1)));

    const threshold = this._gateOpen ? c.ampThreshold * c.gateCloseRatio : c.ampThreshold;
    this._gateOpen = rms > threshold;
    if (!this._gateOpen) return 0;

    let level;
    if (c.autoGain) {
      const reference = Math.max(this._peak * 0.85, c.minReferenceRms);
      level = (rms - threshold) / Math.max(reference - threshold, 1e-4);
    } else {
      level = (rms - threshold) * c.ampScale;
    }
    return clamp(level, 0, 1);
  }

  /**
   * Splits the opening between "aa" and the vowel selected by the spectral
   * centroid. The shares always add up to `level`, so the mouth can never
   * receive "aa" and "ee" at full strength at the same time.
   */
  _computeShapes(level) {
    const c = this.config;
    const shapes = { aa: 0, ee: 0, ih: 0, oh: 0, ou: 0 };
    if (level <= 0) return shapes;

    shapes.aa = level * c.aaShare;
    const vowelLevel = level * (1 - c.aaShare);

    // Position along the breakpoint chain ou -> oh -> ih -> ee, blended
    // proportionally between the two neighbouring shapes (no abrupt jumps).
    const t = c.centroidThresholds;
    const breakpoints = [
      { c: 0, shape: 'ou' },
      { c: t.oh, shape: 'oh' },
      { c: t.ih, shape: 'ih' },
      { c: t.wide, shape: 'ee' },
      { c: 1, shape: 'ee' },
    ];
    const centroid = this._centroid;
    let seg = breakpoints.length - 2;
    for (let i = 0; i < breakpoints.length - 1; i++) {
      if (centroid <= breakpoints[i + 1].c) {
        seg = i;
        break;
      }
    }
    const a = breakpoints[seg];
    const b = breakpoints[seg + 1];
    const span = b.c - a.c;
    const mix = span > 0 ? clamp((centroid - a.c) / span, 0, 1) : 1;
    shapes[a.shape] += (1 - mix) * vowelLevel;
    shapes[b.shape] += mix * vowelLevel;

    // Per-viseme caps (a full "aa" looks far too wide on most models).
    for (const k of Object.keys(shapes)) {
      shapes[k] = Math.min(shapes[k], c.visemeCaps[k] ?? 1);
    }
    // Overall limit on the sum.
    const sum = Object.values(shapes).reduce((s, v) => s + v, 0);
    if (sum > c.maxTotal) {
      const scale = c.maxTotal / sum;
      for (const k of Object.keys(shapes)) shapes[k] *= scale;
    }
    return shapes;
  }

  /** Pulls mouth-bearing emotions back while the mouth is moving. */
  _applyEmotionDuck(mouthOpen) {
    const em = this.expressionManager;
    if (em && typeof em.applySpeechDuck === 'function') {
      em.applySpeechDuck(clamp(mouthOpen, 0, 1), this.config.emotionDuck);
    }
  }

  update() {
    if (!this.enabled) return;
    if (!this.audioManager.isPlaying) {
      this._lastTime = null;
      if (this._anyActive()) {
        this.reset();
      }
      return;
    }

    const em = this.expressionManager;
    if (!em || !em.vrm.expressionManager) return;

    const useCues = this._cues.length > 0 && this._getAvailableVisemes().length > 0;
    const data = useCues ? null : this.audioManager.getAnalyserData();
    if (!useCues && !data) return;

    const now = performance.now();
    const dt = this._lastTime === null ? 1 / 60 : clamp((now - this._lastTime) / 1000, 0.001, 0.1);
    this._lastTime = now;

    if (useCues) {
      this._updateFromCues(dt);
      return;
    }

    const { timeData, freqData } = data;

    // Calculate RMS
    let sumSq = 0;
    for (let i = 0; i < timeData.length; i++) {
      const v = (timeData[i] - 128) / 128;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / timeData.length);
    this._lastRMS = rms;

    const available = this._getAvailableVisemes();
    const level = this._computeLevel(rms, dt);

    // Fallback mode: no visemes available
    if (available.length === 0 && this._fallbackMouthExpression) {
      const key = this._fallbackMouthExpression;
      const target = level * this.config.fallbackCap;
      const smooth = this._smooth(this.prevValues[key] || 0, target, dt);
      this.prevValues[key] = smooth;
      em.setExpressionValue(key, smooth);
      this._applyEmotionDuck(smooth);
      return;
    }

    if (available.length === 0) return;

    // Spectral centroid (only updated while the gate is open, so silence and
    // noise cannot drag the vowel selection around)
    if (this._gateOpen) {
      let weightedSum = 0,
        magSum = 0;
      for (let i = 0; i < freqData.length; i++) {
        const mag = freqData[i];
        weightedSum += i * mag;
        magSum += mag;
      }
      const raw = magSum > 0 ? weightedSum / magSum / freqData.length : this._centroid;
      const alpha = 1 - Math.exp(-dt / Math.max(this.config.centroidSmoothSec, 1e-3));
      this._centroid += (raw - this._centroid) * alpha;
    }

    const shapes = this._computeShapes(level);

    let total = 0;
    for (const k of Object.keys(shapes)) {
      if (!available.includes(k)) continue;

      const smooth = this._smooth(this.prevValues[k], shapes[k], dt);
      this.prevValues[k] = smooth;
      total += smooth;
      em.setExpressionValue(k, smooth);
    }

    this._applyEmotionDuck(total);
  }

  /** Moves the mouth towards the shape of the cue at the current audio position. */
  _updateFromCues(dt) {
    // IdleAnimationManager reads the loudness while speaking, so keep it current.
    this._lastRMS = this.audioManager.getRMS?.() ?? 0;

    const time = this.audioManager.getCurrentTime();
    const cue = this._cues.find((c) => time >= c.start && time < c.end);
    const blend = 1 - Math.pow(1 - clamp(this.config.cueBlend, 0, 1), dt * 60);

    let total = 0;
    for (const viseme of this._getAvailableVisemes()) {
      const target = clamp(cue?.visemes?.[viseme] ?? 0, 0, 1);
      const previous = this.prevValues[viseme] || 0;
      const value = Math.round((previous + (target - previous) * blend) * 1e4) / 1e4;
      this.prevValues[viseme] = value;
      total += value;
      this.expressionManager.setExpressionValue(viseme, value);
    }
    this._applyEmotionDuck(total);
  }

  _anyActive() {
    for (const val of Object.values(this.prevValues)) {
      if (val > 0.01) return true;
    }
    return false;
  }

  reset() {
    const em = this.expressionManager;
    if (!em) return;

    for (const k of Object.keys(this.prevValues)) {
      if (em.hasExpression(k)) {
        em.setExpressionValue(k, 0);
      }
      this.prevValues[k] = 0;
    }

    if (this._fallbackMouthExpression && em.hasExpression(this._fallbackMouthExpression)) {
      em.setExpressionValue(this._fallbackMouthExpression, 0);
      this.prevValues[this._fallbackMouthExpression] = 0;
    }

    this._peak = 0;
    this._gateOpen = false;
    this._centroid = 0.5;
    this._lastTime = null;
    this._applyEmotionDuck(0);
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    if (!enabled) this.reset();
  }

  updateConfig(newConfig) {
    const nested = {};
    for (const key of ['visemeCaps', 'centroidThresholds', 'emotionDuck']) {
      if (newConfig[key]) nested[key] = { ...this.config[key], ...newConfig[key] };
    }
    Object.assign(this.config, newConfig, nested);
  }

  getCurrentRMS() {
    return this._lastRMS;
  }

  dispose() {
    this.reset();
    this._availableVisemes = null;
    logger.info('LipSyncManager disposed');
  }
}
