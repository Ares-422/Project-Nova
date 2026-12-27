// src/ui/timelineEditor/lanes.js
// Lanes, keyframes, blocks and events.

import {
  EASE_NAMES,
  channelDefault,
  channelLabel,
  parseChannel,
  removeKey,
  sampleKeys,
  setKey,
} from '../../core/AnimationTimeline.js';
import { el, option } from './dom.js';

/** Methods of TimelineEditor; `this` is the TimelineEditor instance. */
export const lanesMethods = {
  _renderLanes() {
    this.lanes.replaceChildren();
    this.playhead = [];
    const names = Object.keys(this.clip.channels);
    if (!names.length) {
      this.lanes.appendChild(
        el('div', 'dbg-empty', 'No tracks yet. Add one below (eyelids, pupil, emotion, mouth, pose).'),
      );
      return;
    }
    for (const name of names) this.lanes.appendChild(this._laneRow(name));
  },

  _laneRow(name) {
    const info = parseChannel(name);
    const keys = this.clip.channels[name];
    const row = el('div', 'dbg-track');
    const head = el('div', 'dbg-item');
    head.appendChild(el('span', 'dbg-label', channelLabel(name)));
    const rm = el('button', 'dbg-btn small', '×');
    rm.title = 'Remove track';
    rm.addEventListener('click', () => {
      delete this.clip.channels[name];
      if (this.selected?.channel === name) this.selected = null;
      this._markDirty();
      this._renderAll();
    });
    head.appendChild(rm);
    row.appendChild(head);

    const H = 34;
    const lane = el('div', 'dbg-lane');
    const span = info.max - info.min;
    const yOf = (v) => (1 - (v - info.min) / span) * (H - 8) + 4;

    // curve preview (SVG polyline sampled across the clip)
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', `0 0 100 ${H}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    const zero = document.createElementNS(svgNS, 'line');
    const def = channelDefault(name);
    zero.setAttribute('x1', '0');
    zero.setAttribute('x2', '100');
    zero.setAttribute('y1', String(yOf(def)));
    zero.setAttribute('y2', String(yOf(def)));
    zero.setAttribute('stroke', 'rgba(255,255,255,.12)');
    zero.setAttribute('stroke-width', '0.5');
    zero.setAttribute('vector-effect', 'non-scaling-stroke');
    svg.appendChild(zero);
    const pts = [];
    const N = 80;
    for (let i = 0; i <= N; i++) {
      const t = (i / N) * this.clip.duration;
      pts.push(`${(i / N) * 100},${yOf(sampleKeys(keys, t, def))}`);
    }
    const poly = document.createElementNS(svgNS, 'polyline');
    poly.setAttribute('points', pts.join(' '));
    poly.setAttribute('fill', 'none');
    poly.setAttribute('stroke', '#b4b9c0');
    poly.setAttribute('stroke-width', '1.5');
    poly.setAttribute('vector-effect', 'non-scaling-stroke');
    svg.appendChild(poly);
    lane.appendChild(svg);

    const ph = el('div', 'dbg-playhead');
    lane.appendChild(ph);
    this.playhead.push(ph);

    const xToTime = (clientX) => {
      const rect = lane.getBoundingClientRect();
      return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) * this.clip.duration;
    };
    const yToValue = (clientY) => {
      const rect = lane.getBoundingClientRect();
      const u = 1 - Math.min(1, Math.max(0, (clientY - rect.top - 4) / (rect.height - 8)));
      return info.min + u * span;
    };

    keys.forEach((k, index) => {
      const dot = el('div');
      const isSel = this.selected?.channel === name && this.selected.index === index;
      dot.className = isSel ? 'dbg-key is-selected' : 'dbg-key';
      dot.style.left = `${(k.t / this.clip.duration) * 100}%`;
      dot.style.top = `${yOf(k.v)}px`;
      dot.title = `${k.t.toFixed(2)}s → ${k.v}`;
      dot.addEventListener('pointerdown', (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
        this.selected = { channel: name, index };
        dot.setPointerCapture(ev.pointerId);
        const move = (e) => {
          const t = xToTime(e.clientX);
          const v = yToValue(e.clientY);
          const easeName = keys[index].ease;
          removeKey(this.clip, name, index);
          setKey(this.clip, name, t, v, easeName);
          this.selected = {
            channel: name,
            index: this.clip.channels[name].findIndex(
              (q) => Math.abs(q.t - Math.round(t * 1000) / 1000) < 0.002,
            ),
          };
          this._markDirty();
          this._renderAll();
        };
        const up = () => {
          dot.removeEventListener('pointermove', move);
          dot.removeEventListener('pointerup', up);
        };
        // Re-render replaces the dot, so listen on the document for the rest of the drag.
        const docMove = (e) => move(e);
        const docUp = () => {
          document.removeEventListener('pointermove', docMove);
          document.removeEventListener('pointerup', docUp);
        };
        void up;
        document.addEventListener('pointermove', docMove);
        document.addEventListener('pointerup', docUp);
        this._renderAll();
      });
      lane.appendChild(dot);
    });

    lane.addEventListener('pointerdown', (ev) => {
      if (ev.target !== lane && ev.target !== svg) return;
      const t = xToTime(ev.clientX);
      const v = yToValue(ev.clientY);
      setKey(this.clip, name, t, v, 'easeInOut');
      this.selected = {
        channel: name,
        index: this.clip.channels[name].findIndex((q) => Math.abs(q.t - Math.round(t * 1000) / 1000) < 0.002),
      };
      this._markDirty();
      this._renderAll();
    });

    row.appendChild(lane);
    return row;
  },

  _renderKeyEditor() {
    const ed = this.keyEditor;
    ed.replaceChildren();
    const sel = this.selected;
    const key = sel ? this.clip.channels[sel.channel]?.[sel.index] : null;
    ed.hidden = !key;
    if (!key) return;
    const info = parseChannel(sel.channel);

    ed.appendChild(el('div', 'dbg-heading', `Keyframe · ${channelLabel(sel.channel)}`));
    const grid = el('div', 'dbg-content dbg-cols-3');
    const field = (label, input) => {
      const w = el('label', 'dbg-column');
      w.append(el('span', 'dbg-label', label), input);
      grid.appendChild(w);
    };

    const t = el('input', '');
    t.type = 'number';
    t.step = '0.05';
    t.value = String(key.t);
    const v = el('input', '');
    v.type = 'number';
    v.step = info.type === 'bone' ? '1' : '0.05';
    v.value = String(key.v);
    const e = el('select', '');
    for (const n of EASE_NAMES) option(e, n);
    e.value = key.ease ?? 'linear';
    const apply = () => {
      const tv = Number(t.value);
      const vv = Number(v.value);
      if (!Number.isFinite(tv) || !Number.isFinite(vv)) return;
      removeKey(this.clip, sel.channel, sel.index);
      setKey(this.clip, sel.channel, tv, vv, e.value);
      this.selected = {
        channel: sel.channel,
        index: this.clip.channels[sel.channel].findIndex((q) => Math.abs(q.t - tv) < 0.002),
      };
      this._markDirty();
      this._renderAll();
    };
    t.addEventListener('change', apply);
    v.addEventListener('change', apply);
    e.addEventListener('change', apply);
    field('Time (s)', t);
    field(info.type === 'bone' ? 'Degrees' : 'Value', v);
    field('Ease to next', e);
    ed.appendChild(grid);

    const del = this.createButton(
      'Delete keyframe',
      () => {
        removeKey(this.clip, sel.channel, sel.index);
        this.selected = null;
        this._markDirty();
        this._renderAll();
      },
      'danger',
    );
    ed.appendChild(del);
  },

  _renderBlocks() {
    this.blockList.replaceChildren();
    if (!this.clip.blocks.length) {
      this.blockList.appendChild(
        el('div', 'dbg-empty', 'None. Blocks switch on at "start" and off at "end".'),
      );
      return;
    }
    this.clip.blocks.forEach((b, i) => {
      this.blockList.appendChild(
        this._eventRow(`${b.name}  ·  ${b.start.toFixed(2)}–${b.end.toFixed(2)} s`, () => {
          this.clip.blocks.splice(i, 1);
          this._markDirty();
          this._renderBlocks();
        }),
      );
    });
  },

  _renderVfx() {
    this.vfxList.replaceChildren();
    if (!this.clip.vfx.length) {
      this.vfxList.appendChild(
        el('div', 'dbg-empty', 'None. Effects start at "at" and stop at "stop" (optional).'),
      );
      return;
    }
    this.clip.vfx.forEach((v, i) => {
      const stop = v.stopAt != null ? ` → stop ${v.stopAt.toFixed(2)} s` : '';
      this.vfxList.appendChild(
        this._eventRow(`${v.kind} · ${v.id}  ·  ${v.time.toFixed(2)} s${stop}`, () => {
          this.clip.vfx.splice(i, 1);
          this._markDirty();
          this._renderVfx();
        }),
      );
    });
  },

  _eventRow(text, onRemove) {
    const row = el('div', 'dbg-item');
    row.appendChild(el('span', '', text));
    const rm = el('button', 'dbg-btn small', '×');
    rm.addEventListener('click', onRemove);
    row.appendChild(rm);
    return row;
  },

  // ------------------------------------------------------------------ helpers

  _addChannel(name) {
    if (!name) return;
    if (this.clip.channels[name]) return this._say('Track already exists.', 'error');
    const def = channelDefault(name);
    this.clip.channels[name] = [
      { t: 0, v: def },
      { t: this.clip.duration, v: def },
    ];
    this._markDirty();
    this._renderAll();
  },

  _eyesAt(open) {
    const t = this._playhead();
    setKey(this.clip, 'eyelid.both', Math.max(0, t - 0.12), open ? 0 : 1, 'easeInOut');
    setKey(this.clip, 'eyelid.both', t, open, 'easeInOut');
    this._markDirty();
    this._renderAll();
  },
};
