// src/ui/timelineEditor/build.js
// Builds the editor's user interface.

import { MAX_DESCRIPTION, VFX_KINDS, addBlink, normalizeClip } from '../../core/AnimationTimeline.js';
import { el, option } from './dom.js';

/** Methods of TimelineEditor; `this` is the TimelineEditor instance. */
export const buildMethods = {
  // ------------------------------------------------------------------ layout

  _build() {
    const r = this.root;
    r.replaceChildren();

    const group = (parent, title, open = false) => {
      const details = el('details', 'debug-section dbg-subsection');
      details.open = open;
      const summary = el('summary', '');
      summary.textContent = title;
      details.appendChild(summary);
      const content = el('div', 'dbg-content');
      details.appendChild(content);
      parent.appendChild(details);
      return content;
    };

    const small = (text, fn, variant) => this.createButton(text, fn, variant);

    const clipGroup = group(r, 'Animation & files', true);

    this.status = el('div', 'dbg-status');
    this.status.setAttribute('role', 'status');

    // --- clip bar
    const bar = el('div', 'dbg-row');
    this.clipSelect = el('select', '');
    this.clipSelect.setAttribute('aria-label', 'Select animation');
    this.clipSelect.addEventListener('change', () => this._open(this.clipSelect.value));
    bar.appendChild(this.clipSelect);
    clipGroup.appendChild(bar);

    const bar2 = el('div', 'dbg-content dbg-cols-4');
    bar2.append(
      small('New', () => this._new()),
      small('Save', () => this._save(), 'primary'),
      small('Duplicate', () => this._duplicate()),
      small('Delete', () => this._delete(), 'danger'),
    );
    clipGroup.appendChild(bar2);

    clipGroup.appendChild(this.status);
    const fileGroup = group(clipGroup, 'File storage & tools');
    this.storageInfo = el('div', 'dbg-hint');
    fileGroup.appendChild(this.storageInfo);
    const bar3 = el('div', 'dbg-content dbg-cols-2');
    bar3.append(
      small('Reload files', () => this._reload({ keep: true })),
      small('JSON files → server', () => this._bundledFilesToServer()),
    );
    fileGroup.appendChild(bar3);

    // --- clip properties
    const props = group(r, 'Clip settings');
    props.classList.add('dbg-cols-2');
    this.nameInput = el('input', 'dbg-span');
    this.nameInput.placeholder = 'Name';
    this.nameInput.addEventListener('change', () => {
      this.clip.name = this.nameInput.value.trim() || 'Untitled';
      this._markDirty();
    });
    props.appendChild(this.nameInput);
    this.descInput = el('input', 'dbg-span');
    this.descInput.placeholder = 'Description for the AI (when to use it, optional)';
    this.descInput.maxLength = MAX_DESCRIPTION;
    this.descInput.addEventListener('change', () => {
      const text = this.descInput.value.trim();
      if (text) this.clip.description = text;
      else delete this.clip.description;
      this._markDirty();
    });
    props.appendChild(this.descInput);

    const numField = (label, key, step, min, max) => {
      const wrap = el('label', 'dbg-column');
      wrap.appendChild(el('span', 'dbg-label', label));
      const input = el('input', '');
      input.type = 'number';
      input.step = String(step);
      input.min = String(min);
      input.max = String(max);
      input.addEventListener('change', () => {
        const v = Number(input.value);
        if (!Number.isFinite(v)) return;
        this.clip[key] = Math.min(max, Math.max(min, v));
        if (key === 'duration') this.clip = normalizeClip(this.clip);
        this._markDirty();
        this._renderAll();
      });
      wrap.appendChild(input);
      props.appendChild(wrap);
      return input;
    };
    this.durationInput = numField('Duration (s)', 'duration', 0.1, 0.1, 600);
    this.blendInInput = numField('Fade in (transition) s', 'blendIn', 0.05, 0, 30);
    this.blendOutInput = numField('Fade out (transition) s', 'blendOut', 0.05, 0, 30);
    const loopWrap = el('label', 'dbg-check dbg-end');
    this.loopInput = el('input');
    this.loopInput.type = 'checkbox';
    this.loopInput.addEventListener('change', () => {
      this.clip.loop = this.loopInput.checked;
      this._markDirty();
    });
    loopWrap.append(this.loopInput, document.createTextNode('Loop'));
    props.appendChild(loopWrap);

    const timeline = group(r, 'Timeline & tracks', true);
    timeline.appendChild(
      el('div', 'dbg-hint', 'Click a lane to add a keyframe; drag a keyframe to move it.'),
    );
    const transport = el('div', 'dbg-row');
    this.playBtn = small('Play', () => this._togglePlay(), 'primary');
    this.stopBtn = small('Stop', () => {
      this.player.stop({ fade: 0.25 });
      this._syncTransport();
    });
    this.timeLabel = el('span', 'dbg-value dbg-time', '0.00 / 0.00');
    transport.append(this.playBtn, this.stopBtn, this.timeLabel);
    timeline.appendChild(transport);

    this.scrub = el('input', '');
    this.scrub.type = 'range';
    this.scrub.min = '0';
    this.scrub.max = '3';
    this.scrub.step = '0.01';
    this.scrub.value = '0'; // a range input would otherwise default to the middle of its range
    this.scrub.setAttribute('aria-label', 'Time');
    this.scrub.addEventListener('input', () => this._scrubTo(Number(this.scrub.value)));
    timeline.appendChild(this.scrub);

    // --- channels
    this.lanes = el('div');
    timeline.appendChild(this.lanes);

    const addRow = el('div', 'dbg-row');
    this.channelSelect = el('select', '');
    this._fillChannelSelect();
    const addCh = small('Add track', () => this._addChannel(this.channelSelect.value));
    addCh.classList.add('dbg-fixed');
    addRow.append(this.channelSelect, addCh);
    timeline.appendChild(addRow);

    const quick = el('div', 'dbg-content dbg-cols-3');
    quick.append(
      small('+ Blink here', () => {
        addBlink(this.clip, this._playhead());
        this._markDirty();
        this._renderAll();
      }),
      small('Eyes close', () => this._eyesAt(0)),
      small('Eyes open', () => this._eyesAt(1)),
    );
    timeline.appendChild(quick);

    // selected keyframe editor
    this.keyEditor = el('div', 'dbg-keyframe');
    timeline.appendChild(this.keyEditor);

    // --- blocks
    const blocks = group(r, 'Motion blocks');
    this.blockList = el('div');
    blocks.appendChild(this.blockList);
    const blockRow = el('div', 'dbg-content dbg-cols-block');
    this.blockSelect = el('select', '');
    for (const [cat, names] of Object.entries(this.catalogs.blocks)) {
      const g = document.createElement('optgroup');
      g.label = cat;
      for (const n of names) option(g, n);
      this.blockSelect.appendChild(g);
    }
    this.blockStart = el('input', '');
    this.blockStart.type = 'number';
    this.blockStart.step = '0.1';
    this.blockStart.placeholder = 'start';
    this.blockEnd = el('input', '');
    this.blockEnd.type = 'number';
    this.blockEnd.step = '0.1';
    this.blockEnd.placeholder = 'end';
    const addBlock = small('Add', () => {
      const start = Number(this.blockStart.value || this._playhead());
      const end = Number(this.blockEnd.value || start + 1);
      if (!(end > start)) return this._say('End must be after start.', 'error');
      this.clip.blocks.push({ name: this.blockSelect.value, start, end });
      this.clip = normalizeClip(this.clip);
      this._markDirty();
      this._renderBlocks();
    });
    blockRow.append(this.blockSelect, this.blockStart, this.blockEnd, addBlock);
    blocks.appendChild(blockRow);

    // --- vfx
    const vfx = group(r, 'VFX events');
    this.vfxList = el('div');
    vfx.appendChild(this.vfxList);
    const vfxRow = el('div', 'dbg-content dbg-cols-vfx');
    this.vfxKind = el('select', '');
    for (const k of VFX_KINDS) option(this.vfxKind, k);
    this.vfxId = el('select', '');
    this.vfxKind.addEventListener('change', () => this._fillVfxIds());
    this.vfxTime = el('input', '');
    this.vfxTime.type = 'number';
    this.vfxTime.step = '0.1';
    this.vfxTime.placeholder = 'at';
    this.vfxStop = el('input', '');
    this.vfxStop.type = 'number';
    this.vfxStop.step = '0.1';
    this.vfxStop.placeholder = 'stop';
    const addVfx = small('Add', () => {
      if (!this.vfxId.value) return this._say('No effect available for this kind.', 'error');
      const time = Number(this.vfxTime.value || this._playhead());
      const ev = { kind: this.vfxKind.value, id: this.vfxId.value, time };
      if (this.vfxStop.value !== '') ev.stopAt = Number(this.vfxStop.value);
      this.clip.vfx.push(ev);
      this.clip = normalizeClip(this.clip);
      this._markDirty();
      this._renderVfx();
    });
    vfxRow.append(this.vfxKind, this.vfxId, this.vfxTime, this.vfxStop, addVfx);
    vfx.appendChild(vfxRow);
    this._fillVfxIds();

    // --- sequences
    const sequences = group(r, 'Sequences');
    const seqBar = el('div', 'dbg-row');
    this.seqSelect = el('select', '');
    this.seqSelect.addEventListener('change', () => this._loadSequence(this.seqSelect.value));
    seqBar.appendChild(this.seqSelect);
    sequences.appendChild(seqBar);
    this.seqName = el('input', '');
    this.seqName.placeholder = 'Sequence name';
    sequences.appendChild(this.seqName);
    this.seqDescription = el('input', '');
    this.seqDescription.placeholder = 'Description for the AI (when to use it, optional)';
    this.seqDescription.maxLength = MAX_DESCRIPTION;
    sequences.appendChild(this.seqDescription);
    this.seqList = el('div', '');
    sequences.appendChild(this.seqList);
    const seqAdd = el('div', 'dbg-content dbg-cols-step');
    this.seqClip = el('select', '');
    this.seqTrans = el('input', '');
    this.seqTrans.type = 'number';
    this.seqTrans.step = '0.05';
    this.seqTrans.value = '0.3';
    this.seqTrans.title = 'Cross-fade seconds';
    seqAdd.append(
      this.seqClip,
      this.seqTrans,
      small('Add step', () => {
        this._seqSteps.push({
          clip: this.seqClip.value,
          transition: Math.max(0, Number(this.seqTrans.value) || 0),
        });
        this._renderSeq();
      }),
    );
    sequences.appendChild(seqAdd);
    const seqLoopWrap = el('label', 'dbg-check');
    this.seqLoop = el('input');
    this.seqLoop.type = 'checkbox';
    seqLoopWrap.append(this.seqLoop, document.createTextNode('Loop sequence'));
    sequences.appendChild(seqLoopWrap);
    const seqBtns = el('div', 'dbg-content dbg-cols-3');
    seqBtns.append(
      small('Play seq.', () => this._playSequence()),
      small('Save seq.', () => this._saveSequence()),
      small('Delete seq.', () => this._deleteSequence()),
    );
    sequences.appendChild(seqBtns);

    // --- import / export
    const importExport = group(r, 'Import / export');
    const io = el('div', 'dbg-content dbg-cols-3');
    this.fileInput = el('input');
    this.fileInput.type = 'file';
    this.fileInput.accept = 'application/json,.json';
    this.fileInput.hidden = true;
    this.fileInput.addEventListener('change', () => this._import());
    io.append(
      small('Export JSON', () => this._export()),
      small('Copy JSON', () => this._copyJson()),
      small('Import JSON', () => this.fileInput.click()),
    );
    importExport.append(io, this.fileInput);
  },
};
