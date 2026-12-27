// src/ui/timelineEditor/transport.js
// Playback and scrubbing.

import { normalizeClip } from '../../core/AnimationTimeline.js';

/** Methods of TimelineEditor; `this` is the TimelineEditor instance. */
export const transportMethods = {
  // ------------------------------------------------------------------ transport

  _playhead() {
    const layer = this.player.primary;
    if (layer && layer.clip === this._playingClip) return Math.round(layer.time * 100) / 100;
    return Math.round(Number(this.scrub.value || 0) * 100) / 100;
  },

  _togglePlay() {
    const layer = this.player.primary;
    if (layer && this._playingClip && !this.player.paused) {
      this.player.pause();
    } else if (layer && this.player.paused) {
      this.player.resume();
    } else {
      this._playingClip = normalizeClip(this.clip);
      let start = Number(this.scrub.value) || 0;
      if (start >= this._playingClip.duration - 0.05) start = 0; // never start at the very end
      this.player.play(this._playingClip, { transition: this._playingClip.blendIn, startTime: start });
    }
    this._syncTransport();
  },

  _scrubTo(t) {
    if (!this.player.primary) {
      // Preview a single frame: play paused at t.
      this._playingClip = normalizeClip(this.clip);
      this.player.play(this._playingClip, { transition: 0, startTime: t });
      this.player.pause();
    }
    this.player.seek(t);
    this._syncTransport();
  },

  _syncTransport() {
    const playing = this.player.isPlaying && !this.player.paused;
    this.playBtn.textContent = playing ? 'Pause' : 'Play';
  },

  _tick() {
    if (!this.timeLabel.isConnected) return; // the debug shell moves the groups out of this.root
    const layer = this.player.primary;
    const duration = this.clip.duration;
    this.scrub.max = String(duration);
    if (layer && !this._scrubbing()) {
      this.scrub.value = String(layer.time);
      this.timeLabel.textContent = `${layer.time.toFixed(2)} / ${layer.clip.duration.toFixed(2)}`;
      this.playhead?.forEach((p) => {
        p.style.left = `${Math.min(100, (layer.time / duration) * 100)}%`;
      });
    } else if (!layer) {
      this.timeLabel.textContent = `${Number(this.scrub.value).toFixed(2)} / ${duration.toFixed(2)}`;
      this.playhead?.forEach((p) => {
        p.style.left = `${Math.min(100, (Number(this.scrub.value) / duration) * 100)}%`;
      });
    }
    this._syncTransport();
  },

  _scrubbing() {
    return document.activeElement === this.scrub;
  },
};
