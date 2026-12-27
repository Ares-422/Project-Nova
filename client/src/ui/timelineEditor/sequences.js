// src/ui/timelineEditor/sequences.js
// Sequences, export and import.

import { clipFromJson, normalizeClip, resolveSequenceSteps } from '../../core/AnimationTimeline.js';
import { el } from './dom.js';

/** Methods of TimelineEditor; `this` is the TimelineEditor instance. */
export const sequencesMethods = {
  // ------------------------------------------------------------------ sequences

  _loadSequence(name) {
    const seq = name ? this.store.getSequence(name) : null;
    this._seqSteps = seq ? structuredClone(seq.steps) : [];
    this.seqName.value = seq?.name ?? '';
    this.seqDescription.value = seq?.description ?? '';
    this.seqLoop.checked = Boolean(seq?.loop);
    this._renderSeq();
  },

  _renderSeq() {
    this.seqList.replaceChildren();
    if (!this._seqSteps.length) {
      this.seqList.appendChild(el('div', 'dbg-empty', 'Add steps. "Transition" = cross-fade into the step.'));
      return;
    }
    this._seqSteps.forEach((s, i) => {
      this.seqList.appendChild(
        this._eventRow(
          `${i + 1}. ${s.clip}  ·  ${i === 0 ? 'fade in' : 'transition'} ${s.transition}s`,
          () => {
            this._seqSteps.splice(i, 1);
            this._renderSeq();
          },
        ),
      );
    });
  },

  _playSequence() {
    const steps = resolveSequenceSteps({ steps: this._seqSteps }, (name) => this.store.getClip(name));
    if (!steps.length) return this._say('Sequence is empty or its clips no longer exist.', 'error');
    this.player.playSequence(steps, { loop: this.seqLoop.checked });
    this._playingClip = steps[0].clip;
    this._say(`Playing sequence (${steps.length} steps).`, 'ok');
  },

  async _saveSequence() {
    const name = this.seqName.value.trim();
    if (!name) return this._say('Give the sequence a name.', 'error');
    if (!this._seqSteps.length) return this._say('Add at least one step.', 'error');
    try {
      const result = await this.store.saveSequence({
        name,
        description: this.seqDescription.value,
        loop: this.seqLoop.checked,
        steps: this._seqSteps,
      });
      this._refreshClipSelect(this.clip.name);
      this.seqSelect.value = name;
      this._say(`Saved sequence "${name}" → ${this._where(result)}.`, 'ok');
    } catch (err) {
      this._say(err.message, 'error');
    }
  },

  async _deleteSequence() {
    const name = this.seqSelect.value;
    if (!name) return;
    try {
      await this.store.deleteSequence(name);
      this._refreshClipSelect(this.clip.name);
      this._loadSequence('');
      this._say(`Deleted sequence "${name}".`, 'ok');
    } catch (err) {
      this._say(err.message, 'error');
    }
  },

  // ------------------------------------------------------------------ import / export

  _export() {
    const blob = new Blob([JSON.stringify(normalizeClip(this.clip), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${this.clip.name.replace(/[^\w\-]+/g, '_') || 'animation'}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  },

  async _copyJson() {
    try {
      await navigator.clipboard.writeText(JSON.stringify(normalizeClip(this.clip), null, 2));
      this._say('JSON copied.', 'ok');
    } catch (_) {
      this._say('Clipboard not available. Use Export JSON.', 'error');
    }
  },

  async _import() {
    const file = this.fileInput.files?.[0];
    this.fileInput.value = '';
    if (!file) return;
    try {
      if (file.size > 2_000_000) throw new Error('File too large (max 2 MB).');
      const clip = clipFromJson(await file.text());
      clip.name = this.store.uniqueName(clip.name);
      const result = await this.store.saveClip(clip);
      this._open(clip.name);
      this._say(`Imported "${clip.name}" → ${this._where(result)}.`, 'ok');
    } catch (err) {
      this._say(`Import failed: ${err.message}`, 'error');
    }
  },
};
