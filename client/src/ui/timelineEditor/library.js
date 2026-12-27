// src/ui/timelineEditor/library.js
// Timeline list: open, save, duplicate, delete.

import { MOUTH_VISEMES, createEmptyClip } from '../../core/AnimationTimeline.js';
import { POSE_BONES } from '../../utils/poses.js';
import { option } from './dom.js';

/** Methods of TimelineEditor; `this` is the TimelineEditor instance. */
export const libraryMethods = {
  _fillChannelSelect() {
    const s = this.channelSelect;
    s.replaceChildren();
    const group = (label, items) => {
      const g = document.createElement('optgroup');
      g.label = label;
      for (const [value, text] of items) option(g, value, text);
      s.appendChild(g);
    };
    group('Eyes', [
      ['eyelid.both', 'Eyelids both (1 open … 0 closed)'],
      ['eyelid.left', 'Eyelid left'],
      ['eyelid.right', 'Eyelid right'],
      ['pupil.x', 'Pupil direction X'],
      ['pupil.y', 'Pupil direction Y'],
    ]);
    group('Iris & hair', [
      ['iris.jelly', 'Iris jelly strength (1 = normal)'],
      ['iris.squash', 'Iris squash push (−1 … +1)'],
      ['iris.scale', 'Iris size (1 = normal)'],
      ['hair.windX', 'Hair wind sideways (−1 … +1)'],
      ['hair.windZ', 'Hair wind back/front (−1 … +1)'],
      ['hair.loose', 'Hair floppiness (0 … 1)'],
      ['hair.gain', 'Constant wind gain (1 = normal)'],
    ]);
    group(
      'Emotion',
      this.catalogs.expressions.map((n) => [`emotion.${n}`, n]),
    );
    group(
      'Mouth',
      MOUTH_VISEMES.map((n) => [`mouth.${n}`, `viseme ${n}`]),
    );
    for (const [label, bones] of [
      ['Head', ['neck', 'head']],
      ['Body', ['chest', 'upperChest', 'spine', 'hips']],
      ['Arms', ['leftUpperArm', 'leftLowerArm', 'leftHand', 'rightUpperArm', 'rightLowerArm', 'rightHand']],
      ['Fingers', POSE_BONES.filter((bone) => /^(left|right)(Thumb|Index|Middle|Ring|Little)/.test(bone))],
      ['Legs', ['leftUpperLeg', 'leftLowerLeg', 'rightUpperLeg', 'rightLowerLeg']],
    ]) {
      group(
        `Pose · ${label}`,
        bones.flatMap((b) => ['x', 'y', 'z'].map((a) => [`bone.${b}.${a}`, `${b} ${a.toUpperCase()}°`])),
      );
    }
    // POSE_BONES import keeps the editor in sync if bones are ever added to the shared pose list.
    void POSE_BONES;
  },

  _fillVfxIds() {
    const list = this.catalogs.vfx[this.vfxKind.value] ?? [];
    this.vfxId.replaceChildren();
    for (const item of list) option(this.vfxId, item.id, item.label ?? item.id);
  },

  // ------------------------------------------------------------------ clip management

  _refreshClipSelect(selectName) {
    this.clipSelect.replaceChildren();
    for (const c of this.store.listClips()) {
      const src = this.store.sourceOf(c.name);
      option(
        this.clipSelect,
        c.name,
        `${c.name}  ·  ${src === 'file' ? 'server file' : src === 'bundled' ? 'JSON file' : 'browser only'}`,
      );
    }
    if (selectName) this.clipSelect.value = selectName;

    this.seqClip.replaceChildren();
    for (const c of this.store.listClips()) option(this.seqClip, c.name);

    this.seqSelect.replaceChildren();
    option(this.seqSelect, '', '— new sequence —');
    for (const s of this.store.listSequences()) option(this.seqSelect, s.name);

    const files = [...this.store.items.clips.values()].filter((e) => e.source === 'file').length;
    this.storageInfo.textContent = this.store.online
      ? `Animation server connected · ${files} clip file(s) in server_animation/clips (one JSON per animation).`
      : 'Animation server offline: individual JSON files are loaded from the client folder; browser edits stay in this browser.';
    this.storageInfo.dataset.kind = this.store.online ? 'ok' : 'offline';
  },

  async _reload({ keep }) {
    const current = keep ? this.clip?.name : null;
    this._say('Loading files …');
    await this.store.sync();
    const name = current && this.store.getClip(current) ? current : (this.store.listClips()[0]?.name ?? null);
    this._open(name);
    const errs = this.store.loadErrors;
    const fileErrors = errs.filter(
      (error) =>
        !error.startsWith('Animation server unreachable (') &&
        error !== 'The animation server is not responding.',
    );
    if (fileErrors.length)
      this._say(
        `Loaded with problems: ${fileErrors.slice(0, 2).join(' · ')}${fileErrors.length > 2 ? ' …' : ''}`,
        'error',
      );
    else
      this._say(
        this.store.online
          ? 'Files loaded.'
          : 'Local JSON files loaded; the animation server is optional and offline.',
        this.store.online ? 'ok' : 'info',
      );
  },

  async _bundledFilesToServer() {
    try {
      const n = await this.store.exportBundledFilesToServer();
      this._refreshClipSelect(this.clip.name);
      this._say(
        n
          ? `Wrote ${n} JSON file(s) to server_animation.`
          : 'All individual JSON files are already on the server.',
        'ok',
      );
    } catch (err) {
      this._say(err.message, 'error');
    }
  },

  _open(name) {
    const stored = name ? this.store.getClip(name) : null;
    this.clip = stored ? structuredClone(stored) : createEmptyClip(this.store.uniqueName('New animation'));
    this.selected = null;
    this.dirty = false;
    this.scrub.value = '0';
    this._refreshClipSelect(this.clip.name);
    this._renderAll();
    this._say(
      this.store.isBundledFile(this.clip.name)
        ? 'JSON animation file: use "Copy" to make an editable browser copy.'
        : 'Click a lane to add a keyframe, drag dots to move them.',
    );
  },

  _new() {
    this.clip = createEmptyClip(this.store.uniqueName('New animation'));
    this.selected = null;
    this.dirty = true;
    this._refreshClipSelect();
    option(this.clipSelect, this.clip.name, `${this.clip.name}  ·  unsaved`);
    this.clipSelect.value = this.clip.name;
    this._renderAll();
  },

  async _duplicate() {
    const copy = structuredClone(this.clip);
    copy.name = this.store.uniqueName(this.clip.name);
    this.clip = copy;
    this.dirty = true;
    await this._save();
  },

  _where(result) {
    return result.source === 'file' ? `file ${result.id}.json` : 'this browser (server not reachable)';
  },

  async _save() {
    try {
      const result = await this.store.saveClip(this.clip);
      this.clip = structuredClone(result.data);
      this.dirty = false;
      this._refreshClipSelect(this.clip.name);
      this._renderAll();
      this._say(`Saved "${this.clip.name}" → ${this._where(result)}.`, 'ok');
    } catch (err) {
      this._say(err.message, 'error');
    }
  },

  async _delete() {
    try {
      const name = this.clip.name;
      await this.store.deleteClip(name);
      this.player.stop({ fade: 0 });
      this._open(this.store.listClips()[0]?.name ?? null);
      this._say(`Deleted "${name}".`, 'ok');
    } catch (err) {
      this._say(err.message, 'error');
    }
  },
};
