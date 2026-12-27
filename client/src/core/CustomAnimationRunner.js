// src/core/CustomAnimationRunner.js
//
// Starts custom timeline animations (clips / sequences from the Animations tab) on behalf of the
// chat: the server sends a script event {type: 'custom', kind: 'clip'|'sequence', name} when the
// LLM wrote [CUSTOM:sequence:Look, shock, shy], and this class resolves the name against the
// TimelineStore and hands it to the TimelinePlayer.
//
// Non-looping clips and sequences simply play to their end (the tail fade of the clip handles that),
// even when the reply is over or - when the reply is streamed sentence by sentence - the next
// sentence has already started. Only endless (looping) animations started HERE are stopped by
// stopOwned(), so a clip that someone plays by hand from the debug panel is never cut off.

import { resolveSequenceSteps } from './AnimationTimeline.js';

const RESYNC_MIN_INTERVAL_MS = 5000;

export class CustomAnimationRunner {
  /**
   * @param {object} deps
   * @param {import('./TimelinePlayer.js').TimelinePlayer} deps.timeline
   * @param {import('../managers/TimelineStore.js').TimelineStore} deps.store
   * @param {() => number} [deps.now] clock in ms (tests)
   */
  constructor({ timeline, store, now = () => Date.now() }) {
    this.timeline = timeline;
    this.store = store;
    this.now = now;
    this._looping = false;
    this._lastSync = -Infinity;
  }

  /** True while an endless animation started by the chat may still be running. */
  get looping() {
    return this._looping;
  }

  /** Loads the clips/sequences once at startup so the first [CUSTOM:...] tag does not wait for the network. */
  async prefetch() {
    this._lastSync = this.now();
    try {
      await this.store.sync();
    } catch (_) {
      /* offline: play() retries later */
    }
  }

  _find(kind, name) {
    if (kind === 'sequence') {
      const sequence = this.store.getSequence(name);
      return sequence ? { type: 'sequence', data: sequence } : null;
    }
    if (kind === 'clip') {
      const clip = this.store.getClip(name);
      return clip ? { type: 'clip', data: clip } : null;
    }
    // Unknown kind: prefer a sequence, like the server does.
    return this._find('sequence', name) ?? this._find('clip', name);
  }

  /**
   * @param {'clip'|'sequence'|null|undefined} kind
   * @param {string} name display name of the clip / sequence
   * @returns {Promise<boolean>} true if something was started
   */
  async play(kind, name) {
    if (!name) return false;
    let found = this._find(kind, name);

    // The store is filled when the app starts; a clip saved afterwards (or a server that was
    // unreachable at first) is picked up by a re-sync, at most once every few seconds.
    if (!found && this.now() - this._lastSync >= RESYNC_MIN_INTERVAL_MS) {
      this._lastSync = this.now();
      try {
        await this.store.sync();
      } catch (_) {
        /* offline: keep what we have */
      }
      found = this._find(kind, name);
    }
    if (!found) return false;

    if (found.type === 'sequence') {
      const steps = resolveSequenceSteps(found.data, (clipName) => this.store.getClip(clipName));
      if (!steps.length) return false;
      this.timeline.playSequence(steps, { loop: found.data.loop });
      this._looping = Boolean(found.data.loop) || steps.some((s) => s.clip.loop);
    } else {
      this.timeline.play(found.data);
      this._looping = Boolean(found.data.loop);
    }
    return true;
  }

  /** End of the reply / a new reply begins: fades out an endless animation the chat started. */
  stopOwned({ fade = 0.4 } = {}) {
    if (!this._looping) return;
    this._looping = false;
    this.timeline.stop({ fade });
  }
}
