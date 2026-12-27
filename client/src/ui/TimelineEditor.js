// src/ui/TimelineEditor.js
//
// Editor for custom timeline animations (Animations tab -> "Custom animations").
// Lanes: click empty space to add a keyframe at that time (value = current curve value),
// click a dot to select it, drag to move it.

import { el } from './timelineEditor/dom.js';
import { addMethods } from '../utils/mixin.js';
import { buildMethods } from './timelineEditor/build.js';
import { libraryMethods } from './timelineEditor/library.js';
import { transportMethods } from './timelineEditor/transport.js';
import { lanesMethods } from './timelineEditor/lanes.js';
import { sequencesMethods } from './timelineEditor/sequences.js';

export class TimelineEditor {
  /**
   * @param {object} deps
   * @param {import('../core/TimelinePlayer.js').TimelinePlayer} deps.player
   * @param {import('../managers/TimelineStore.js').TimelineStore} deps.store
   * @param {(text:string, onClick:Function)=>HTMLElement} deps.createButton
   * @param {object} deps.catalogs  { blocks: string[], expressions: string[], vfx: {scene:[], particle:[], avatar:[]} }
   */
  constructor({ player, store, createButton, catalogs }) {
    this.player = player;
    this.store = store;
    this.createButton = createButton;
    this.catalogs = catalogs;

    this.clip = null; // working copy being edited
    this.selected = null; // { channel, index }
    this.dirty = false;
    this.root = el('div');
    this._timer = null;
    this._seqSteps = [];
  }

  mount(parent) {
    parent.appendChild(this.root);
    this._build();
    this._open(this.store.listClips()[0]?.name ?? null); // bundled files + local right away
    this._reload({ keep: false }); // then the files from the server
    this._timer = setInterval(() => this._tick(), 80);
    this.player.onChange = () => this._syncTransport();
  }

  dispose() {
    clearInterval(this._timer);
    this.player.onChange = null;
  }

  _markDirty() {
    this.dirty = true;
    this._say(
      this.store.isBundledFile(this.clip.name)
        ? 'Unsaved changes (copy this JSON file first to edit it).'
        : 'Unsaved changes.',
    );
  }

  _say(text, kind = 'info') {
    this.status.textContent = text;
    this.status.dataset.kind = kind;
  }

  // ------------------------------------------------------------------ rendering

  _renderAll() {
    this.nameInput.value = this.clip.name;
    this.descInput.value = this.clip.description ?? '';
    this.durationInput.value = String(this.clip.duration);
    this.blendInInput.value = String(this.clip.blendIn);
    this.blendOutInput.value = String(this.clip.blendOut);
    this.loopInput.checked = this.clip.loop;
    this.scrub.max = String(this.clip.duration);
    this._renderLanes();
    this._renderKeyEditor();
    this._renderBlocks();
    this._renderVfx();
    this._renderSeq();
  }
}

addMethods(TimelineEditor, buildMethods, libraryMethods, transportMethods, lanesMethods, sequencesMethods);
