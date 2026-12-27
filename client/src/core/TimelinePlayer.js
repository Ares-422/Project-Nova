// src/core/TimelinePlayer.js
//
// Plays clips from AnimationTimeline.js on the avatar. Several clips can run at once while they
// cross-fade (that is what a "transition" is): every layer has a fade weight, the final value of a
// channel is   default + Σ weight_i · (value_i − default).
//
// Drives (all optional, missing controllers are skipped):
//   bones ........ motionBlocks.setBoneRotation (offsets on top of the running animation)
//   emotion/mouth  expressions.setExpression
//   eyelids ...... motionBlocks.setEyelidOpenness
//   pupil ........ motionBlocks.setLookDirection
//   morph ........ vrm.setCustomMorphValue
//   hair ......... wind.setExternal({x, z, loose, gain})  (WindManager)
//   iris ......... motionBlocks.irisJelly.setControls({jelly, squash, scale})
//   blocks ....... motionBlocks.setActive
//   vfx .......... sceneVFX / particleVFX / avatarVFX .play(id) / .stop(id)
//
// Call update(dt) once per frame BEFORE motionBlocks.update().

import {
  EASINGS,
  parseChannel,
  channelDefault,
  sampleClip,
  activeBlocksAt,
  vfxEventsBetween,
  tailEnvelope,
} from './AnimationTimeline.js';
import { clamp } from '../utils/helpers.js';

const EPS = 0.0005;

export class TimelinePlayer {
  constructor({
    motionBlocks = null,
    expressions = null,
    vrm = null,
    sceneVFX = null,
    particleVFX = null,
    avatarVFX = null,
    wind = null,
  } = {}) {
    this.motionBlocks = motionBlocks;
    this.wind = wind; // WindManager (can be attached later, see setWind)
    this.expressions = expressions;
    this.vrm = vrm;
    this.vfx = { scene: sceneVFX, particle: particleVFX, avatar: avatarVFX };

    this.layers = [];
    this.speed = 1;
    this.paused = false;
    this.onChange = null; // () => void, fired on play/stop/end (not per frame)

    this._touched = new Set(); // channels we wrote last frame (to release them later)
    this._ownedBlocks = new Map(); // block name -> number of layers wanting it on
    this._sequence = null; // { steps, index, loop, resolveClip }
  }

  /** The WindManager is created after the debug system, so app.js attaches it afterwards. */
  setWind(wind) {
    this.wind = wind;
  }

  // ------------------------------------------------------------------ state

  get isPlaying() {
    return this.layers.some((l) => l.target > 0);
  }
  get primary() {
    return [...this.layers].reverse().find((l) => l.target > 0) ?? null;
  }
  get time() {
    return this.primary?.time ?? 0;
  }
  get duration() {
    return this.primary?.clip.duration ?? 0;
  }
  get clipName() {
    return this.primary?.clip.name ?? null;
  }

  _emit() {
    try {
      this.onChange?.();
    } catch (_) {
      /* UI errors must not break playback */
    }
  }

  _makeLayer(clip, fadeIn, startTime = 0) {
    const layer = {
      clip,
      time: startTime,
      fade: fadeIn <= 0 ? 1 : 0,
      fadeIn: Math.max(fadeIn, 0),
      fadeOut: Math.max(clip.blendOut, 0),
      target: 1,
      blocks: new Set(),
      vfxStarted: new Set(),
      lastEventTime: startTime <= 0 ? -1 : startTime,
      ended: false,
    };
    return layer;
  }

  // ------------------------------------------------------------------ transport

  /**
   * Starts a clip. Already running clips fade out over `transition` seconds while the new one fades in
   * (cross-fade). `transition` defaults to the clip's own blendIn.
   */
  play(clip, { transition = clip.blendIn, startTime = 0, keepSequence = false } = {}) {
    if (!keepSequence) this._sequence = null;
    for (const l of this.layers) {
      l.target = 0;
      l.fadeOut = Math.max(transition, 0);
    }
    this.layers.push(this._makeLayer(clip, transition, startTime));
    this.paused = false;
    this._emit();
  }

  /**
   * Plays clips one after another. steps = [{clip: <clip object>, transition: seconds}]; `transition`
   * is the cross-fade between the previous clip and this one (overlap at the end of the previous one).
   */
  playSequence(steps, { loop = false } = {}) {
    const list = steps.filter((s) => s?.clip);
    if (!list.length) return;
    this._sequence = { steps: list, index: 0, loop };
    this.play(list[0].clip, { transition: list[0].transition ?? list[0].clip.blendIn, keepSequence: true });
  }

  /** Fades everything out and releases all controlled channels. */
  stop({ fade = 0.3 } = {}) {
    this._sequence = null;
    if (fade <= 0) {
      for (const l of this.layers) this._disposeLayer(l);
      this.layers = [];
      this._releaseUntouched(new Set());
      this._emit();
      return;
    }
    for (const l of this.layers) {
      l.target = 0;
      l.fadeOut = fade;
    }
    this._emit();
  }

  pause() {
    this.paused = true;
    this._emit();
  }
  resume() {
    this.paused = false;
    this._emit();
  }

  /** Jumps the main clip to `time` and applies that frame immediately (VFX events are not fired). */
  seek(time) {
    const layer = this.primary;
    if (!layer) return;
    layer.time = clamp(time, 0, layer.clip.duration);
    layer.lastEventTime = layer.time;
    layer.fade = 1;
    this.update(0, { advance: false });
  }

  // ------------------------------------------------------------------ frame update

  update(dt = 1 / 60, { advance = true } = {}) {
    dt = clamp(dt, 0, 0.1);
    if (!this.layers.length && !this._touched.size) return;

    const step = advance && !this.paused ? dt * this.speed : 0;

    for (const layer of this.layers) this._advanceLayer(layer, step, advance && !this.paused);
    this._runSequence();

    // Drop layers that are completely faded out.
    const alive = [];
    let removed = false;
    for (const l of this.layers) {
      if (l.target === 0 && l.fade <= EPS) {
        this._disposeLayer(l);
        removed = true;
      } else alive.push(l);
    }
    this.layers = alive;

    this._apply();
    if (removed && !this.layers.length) this._emit();
  }

  _advanceLayer(layer, step, fireEvents) {
    const { clip } = layer;

    // Fade weight (linear ramp, shaped with smoothstep when applied).
    if (layer.target > layer.fade) {
      layer.fade = layer.fadeIn <= 0 ? 1 : Math.min(1, layer.fade + (step || 0) / layer.fadeIn);
      if (step === 0 && layer.fadeIn > 0 && layer.fade < 1) layer.fade = Math.max(layer.fade, 0);
    } else if (layer.target < layer.fade) {
      layer.fade = layer.fadeOut <= 0 ? 0 : Math.max(0, layer.fade - (step || 0) / layer.fadeOut);
    }

    if (step <= 0) return;

    const prev = layer.time;
    layer.time += step;

    if (clip.loop) {
      if (layer.time >= clip.duration) {
        if (fireEvents) this._fireEvents(layer, prev, clip.duration);
        layer.time %= clip.duration;
        layer.lastEventTime = -1;
        layer.vfxStarted.clear();
        this._fireEvents(layer, -1, layer.time);
        layer.lastEventTime = layer.time;
        return;
      }
    } else if (layer.time >= clip.duration) {
      layer.time = clip.duration;
      if (fireEvents) this._fireEvents(layer, prev, layer.time);
      layer.lastEventTime = layer.time;
      if (!layer.ended) {
        layer.ended = true;
        layer.target = 0; // clip is over: its tail envelope already faded it out
        layer.fadeOut = 0;
        layer.fade = 0;
      }
      return;
    }
    if (fireEvents) this._fireEvents(layer, prev, layer.time);
    layer.lastEventTime = layer.time;
  }

  _fireEvents(layer, from, to) {
    for (const { action, event } of vfxEventsBetween(layer.clip, from, to)) {
      const key = `${event.kind}:${event.id}`;
      if (action === 'play') {
        layer.vfxStarted.add(key);
        this._vfxCall(event.kind, 'play', event.id);
      } else {
        layer.vfxStarted.delete(key);
        this._vfxCall(event.kind, 'stop', event.id);
      }
    }
  }

  _vfxCall(kind, method, id) {
    const controller = this.vfx[kind];
    if (!controller || typeof controller[method] !== 'function') return;
    try {
      const result = controller[method](id);
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch (_) {
      /* an unknown effect id must not stop the animation */
    }
  }

  _runSequence() {
    const seq = this._sequence;
    if (!seq) return;
    const current = this.primary;
    if (!current) {
      // Everything already finished -> nothing left to chain.
      this._sequence = null;
      return;
    }
    const nextIndex = seq.index + 1;
    const hasNext = nextIndex < seq.steps.length || seq.loop;
    if (!hasNext || current.clip.loop) return;

    const next = seq.steps[nextIndex % seq.steps.length];
    const overlap = clamp(next.transition ?? 0.3, 0, current.clip.duration);
    if (current.time >= current.clip.duration - overlap - EPS) {
      seq.index = nextIndex % seq.steps.length;
      this.play(next.clip, { transition: overlap, keepSequence: true });
    }
  }

  // ------------------------------------------------------------------ applying to the avatar

  _layerWeight(layer) {
    const fade = EASINGS.smooth(clamp(layer.fade, 0, 1));
    return fade * tailEnvelope(layer.clip, layer.time);
  }

  _apply() {
    const sums = new Map(); // channel -> Σ w·(v − def)
    const weights = new Map(); // channel -> Σ w (to know whether anything drives it)
    const wantedBlocks = new Map();

    for (const layer of this.layers) {
      const w = this._layerWeight(layer);
      const sampled = sampleClip(layer.clip, layer.time);
      for (const [name, value] of sampled) {
        const def = channelDefault(name);
        sums.set(name, (sums.get(name) ?? 0) + w * (value - def));
        weights.set(name, (weights.get(name) ?? 0) + w);
      }
      const blocks = activeBlocksAt(layer.clip, layer.time);
      layer.blocks = blocks;
      if (w > 0.02) for (const name of blocks) wantedBlocks.set(name, true);
    }

    const touched = new Set();
    const pupil = { x: 0, y: 0, weight: 0 };
    const eyelids = {};
    const hair = {};
    const iris = {};

    for (const [name, delta] of sums) {
      const info = parseChannel(name);
      if (!info) continue;
      const value = clamp(info.def + delta, info.min, info.max);
      touched.add(name);

      switch (info.type) {
        case 'bone':
          this._try(() => this.motionBlocks?.setBoneRotation(info.target, info.axis, value));
          break;
        case 'emotion':
        case 'mouth':
          this.expressions?.setExpression?.(info.target, value);
          break;
        case 'eyelid':
          eyelids[info.target] = value;
          break;
        case 'pupil':
          pupil[info.axis] = value;
          pupil.weight = Math.max(pupil.weight, Math.min(1, weights.get(name)));
          break;
        case 'morph':
          this.vrm?.setCustomMorphValue?.(info.target, value);
          break;
        case 'hair':
          hair[info.target] = value;
          break;
        case 'iris':
          iris[info.target] = value;
          break;
        default:
          break;
      }
    }

    if (Object.keys(hair).length) {
      this.wind?.setExternal?.({
        x: hair.windX ?? 0,
        z: hair.windZ ?? 0,
        loose: hair.loose ?? 0,
        gain: hair.gain ?? 1,
      });
    }
    if (Object.keys(iris).length) {
      this.motionBlocks?.irisJelly?.setControls?.({
        jelly: iris.jelly ?? 1,
        squash: iris.squash ?? 0,
        scale: iris.scale ?? 1,
      });
    }

    if (this.motionBlocks) {
      if ('both' in eyelids) this.motionBlocks.setEyelidOpenness('both', eyelids.both);
      if ('left' in eyelids) this.motionBlocks.setEyelidOpenness('left', eyelids.left);
      if ('right' in eyelids) this.motionBlocks.setEyelidOpenness('right', eyelids.right);
      this.motionBlocks.setLookDirection?.(pupil.x, pupil.y, pupil.weight);
    }

    this._syncBlocks(wantedBlocks);
    this._releaseUntouched(touched);
    this._touched = touched;
  }

  _try(fn) {
    try {
      fn();
    } catch (_) {
      /* unsupported bone on this model */
    }
  }

  _syncBlocks(wanted) {
    if (!this.motionBlocks) return;
    for (const name of wanted.keys()) {
      if (!this._ownedBlocks.has(name)) {
        this._ownedBlocks.set(name, true);
        this.motionBlocks.setActive(name, true);
      }
    }
    for (const name of [...this._ownedBlocks.keys()]) {
      if (!wanted.has(name)) {
        this._ownedBlocks.delete(name);
        this.motionBlocks.setActive(name, false);
      }
    }
  }

  /** Channels written last frame but not this frame go back to neutral exactly once. */
  _releaseUntouched(touchedNow) {
    let eyelidTouchedBefore = false;
    let eyelidTouchedNow = false;
    let pupilTouchedBefore = false;
    let pupilTouchedNow = false;
    let hairBefore = false;
    let hairNow = false;
    let irisBefore = false;
    let irisNow = false;

    for (const name of this._touched) {
      const info = parseChannel(name);
      if (!info) continue;
      if (info.type === 'eyelid') eyelidTouchedBefore = true;
      if (info.type === 'pupil') pupilTouchedBefore = true;
      if (info.type === 'hair') hairBefore = true;
      if (info.type === 'iris') irisBefore = true;
      if (touchedNow.has(name)) continue;

      switch (info.type) {
        case 'bone':
          this._try(() => this.motionBlocks?.setBoneRotation(info.target, info.axis, 0));
          break;
        case 'emotion':
        case 'mouth':
          this.expressions?.setExpression?.(info.target, 0);
          break;
        case 'morph':
          this.vrm?.setCustomMorphValue?.(info.target, 0);
          break;
        default:
          break;
      }
    }
    for (const name of touchedNow) {
      const type = parseChannel(name)?.type;
      if (type === 'eyelid') eyelidTouchedNow = true;
      if (type === 'pupil') pupilTouchedNow = true;
      if (type === 'hair') hairNow = true;
      if (type === 'iris') irisNow = true;
    }
    if (hairBefore && !hairNow) this.wind?.resetExternal?.();
    if (irisBefore && !irisNow)
      this.motionBlocks?.irisJelly?.setControls?.({ jelly: 1, squash: 0, scale: 1 });

    if (eyelidTouchedBefore && !eyelidTouchedNow) this.motionBlocks?.resetEyelidControls?.();
    if (pupilTouchedBefore && !pupilTouchedNow) this.motionBlocks?.setLookDirection?.(0, 0, 0);
  }

  _disposeLayer(layer) {
    // Effects started by this layer and still running are stopped with it.
    for (const key of layer.vfxStarted) {
      const [kind, ...rest] = key.split(':');
      this._vfxCall(kind, 'stop', rest.join(':'));
    }
    layer.vfxStarted.clear();
  }

  dispose() {
    this.stop({ fade: 0 });
    for (const name of [...this._ownedBlocks.keys()]) this.motionBlocks?.setActive(name, false);
    this._ownedBlocks.clear();
  }
}
