// src/managers/TimelineStore.js
//
// Keeps clips and sequences. Where they live (source):
//   file    one JSON file per item in server_animation/clips|sequences (read + write via the server)
//   local   browser localStorage (used when the animation server is not reachable)
//   bundled individual client-side JSON files; read-only, used when no file with the same name exists
//
// Saving writes a file when the server is online (and removes an older local copy), otherwise localStorage.

import { normalizeClip, normalizeSequence, slugify } from '../core/AnimationTimeline.js';
import { FILE_ID_PATTERN } from './TimelineClient.js';

const CLIPS_KEY = 'nova.timeline.clips';
const SEQ_KEY = 'nova.timeline.sequences';
const BUNDLED_FOLDERS = {
  clips: new URL('../animations_custom/clips/', import.meta.url).href,
  sequences: new URL('../animations_custom/sequences/', import.meta.url).href,
};

function readJson(storage, key, fallback) {
  try {
    const raw = storage?.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) {
    return fallback;
  }
}

const byName = (a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });

export function parseJsonDirectoryListing(html, folderUrl) {
  const base = new URL(folderUrl);
  const files = new Set();
  for (const match of String(html).matchAll(/href="([^"?#]+)"/gi)) {
    let url;
    try {
      url = new URL(decodeURIComponent(match[1]), base);
    } catch (_) {
      continue;
    }
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) continue;
    const file = url.pathname.slice(base.pathname.length);
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}\.json$/i.test(file)) continue;
    files.add(file);
  }
  return [...files].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
}

export class TimelineStore {
  /**
   * @param {object} [opts]
   * @param {Storage|null} [opts.storage]
   * @param {import('./TimelineClient.js').TimelineClient|null} [opts.client] null = local only
   * @param {typeof fetch|null} [opts.assetFetch] fetch for bundled JSON files
   * @param {{clips:string,sequences:string}} [opts.assetFolders]
   */
  constructor({
    storage = globalThis.localStorage ?? null,
    client = null,
    assetFetch = typeof window !== 'undefined' ? window.fetch.bind(window) : null,
    assetFolders = BUNDLED_FOLDERS,
  } = {}) {
    this.storage = storage;
    this.client = client;
    this.assetFetch = assetFetch;
    this.assetFolders = assetFolders;
    this.online = false;
    this.loadErrors = [];
    this.reset();
  }

  reset() {
    this.items = {
      clips: new Map(), // name -> { data, source, id }
      sequences: new Map(),
    };
    this.bundled = {
      clips: new Map(),
      sequences: new Map(),
    };

    const local = [
      ['clips', CLIPS_KEY, normalizeClip],
      ['sequences', SEQ_KEY, normalizeSequence],
    ];
    for (const [kind, key, normalize] of local) {
      const saved = readJson(this.storage, key, []);
      for (const raw of Array.isArray(saved) ? saved : []) {
        const data = normalize(raw);
        const existing = this.items[kind].get(data.name);
        if (!existing || existing.source === 'bundled')
          this.items[kind].set(data.name, { data, source: 'local', id: null });
      }
    }
  }

  async _loadBundledFiles() {
    if (!this.assetFetch) return;
    for (const [kind, normalize] of [
      ['clips', normalizeClip],
      ['sequences', normalizeSequence],
    ]) {
      const folderUrl = this.assetFolders[kind];
      try {
        const listing = await this.assetFetch(folderUrl);
        if (!listing.ok) throw new Error(`HTTP ${listing.status}`);
        const files = parseJsonDirectoryListing(await listing.text(), folderUrl);
        for (const file of files) {
          try {
            const response = await this.assetFetch(new URL(file, folderUrl).href);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const data = normalize(await response.json());
            if (!data.name) throw new Error('Missing animation name');
            this.bundled[kind].set(data.name, data);
            if (!this.items[kind].has(data.name)) {
              this.items[kind].set(data.name, { data, source: 'bundled', id: null });
            }
          } catch (err) {
            this.loadErrors.push(`${kind}/${file}: ${err.message}`);
          }
        }
      } catch (err) {
        this.loadErrors.push(`${kind}: bundled files unavailable (${err.message})`);
      }
    }
  }

  /** Loads individual JSON files, browser clips, and optional server files. */
  async sync() {
    this.reset();
    this.loadErrors = [];
    await this._loadBundledFiles();
    if (!this.client) {
      this.online = false;
      return this;
    }
    try {
      for (const [kind, normalize] of [
        ['clips', normalizeClip],
        ['sequences', normalizeSequence],
      ]) {
        const { items, errors } = await this.client.list(kind);
        for (const { id, data } of items) {
          const clean = normalize(data);
          this.items[kind].set(clean.name, { data: clean, source: 'file', id });
        }
        this.loadErrors.push(...errors.map((e) => `${kind}/${e.file}: ${e.error}`));
      }
      this.online = true;
    } catch (err) {
      this.online = false;
      this.loadErrors.push(err.message);
    }
    return this;
  }

  _persistLocal() {
    try {
      for (const [kind, key] of [
        ['clips', CLIPS_KEY],
        ['sequences', SEQ_KEY],
      ]) {
        const list = [...this.items[kind].values()].filter((e) => e.source === 'local').map((e) => e.data);
        this.storage?.setItem(key, JSON.stringify(list));
      }
      return true;
    } catch (_) {
      return false; // quota / private mode: still usable until reload
    }
  }

  // ------------------------------------------------------------------ queries

  _list(kind) {
    return [...this.items[kind].values()].map((e) => e.data).sort(byName);
  }
  listClips() {
    return this._list('clips');
  }
  listSequences() {
    return this._list('sequences');
  }
  getClip(name) {
    return this.items.clips.get(name)?.data ?? null;
  }
  getSequence(name) {
    return this.items.sequences.get(name)?.data ?? null;
  }
  sourceOf(name, kind = 'clips') {
    return this.items[kind].get(name)?.source ?? null;
  }
  isBundledFile(name) {
    return this.sourceOf(name) === 'bundled';
  }

  /** Free name: "Name copy", "Name copy 2", ... */
  uniqueName(base) {
    const root = String(base).slice(0, 52);
    if (!this.items.clips.has(root)) return root;
    let i = 1;
    while (this.items.clips.has(`${root} copy${i > 1 ? ` ${i}` : ''}`)) i++;
    return `${root} copy${i > 1 ? ` ${i}` : ''}`;
  }

  // ------------------------------------------------------------------ writes

  /** File id for a name: reuse the existing file, else a free slug. */
  _fileIdFor(kind, name) {
    const existing = this.items[kind].get(name);
    if (existing?.id) return existing.id;
    const base = slugify(name).slice(0, 56) || kind.slice(0, -1);
    const used = new Set([...this.items[kind].values()].map((e) => e.id).filter(Boolean));
    let id = base;
    for (let i = 2; used.has(id) || !FILE_ID_PATTERN.test(id); i++)
      id = `${base}_${i}`.replace(/^[^A-Za-z0-9]+/, 'x');
    return id;
  }

  async _save(kind, normalize, raw) {
    const data = normalize(raw);
    const existing = this.items[kind].get(data.name);
    if (existing?.source === 'bundled') {
      throw new Error(`"${data.name}" is a bundled JSON file. Use Copy to edit it under a different name.`);
    }

    if (this.client && this.online) {
      const id = this._fileIdFor(kind, data.name);
      await this.client.save(kind, id, data); // throws TimelineError -> caller shows it
      this.items[kind].set(data.name, { data, source: 'file', id });
      this._persistLocal(); // drops a stale local copy of the same name
      return { data, source: 'file', id };
    }

    this.items[kind].set(data.name, { data, source: 'local', id: null });
    const ok = this._persistLocal();
    return { data, source: 'local', id: null, persisted: ok };
  }

  saveClip(raw) {
    return this._save('clips', normalizeClip, raw);
  }
  saveSequence(raw) {
    return this._save('sequences', normalizeSequence, raw);
  }

  async _delete(kind, name) {
    const entry = this.items[kind].get(name);
    if (!entry) return false;
    if (entry.source === 'bundled') throw new Error('Bundled JSON files cannot be deleted.');
    if (entry.source === 'file') await this.client.remove(kind, entry.id);
    this.items[kind].delete(name);
    this._persistLocal();
    const bundled = this.bundled[kind].get(name);
    if (bundled) this.items[kind].set(name, { data: structuredClone(bundled), source: 'bundled', id: null });
    return true;
  }

  deleteClip(name) {
    return this._delete('clips', name);
  }
  deleteSequence(name) {
    return this._delete('sequences', name);
  }

  /** Copies individual bundled JSON files to the animation server unless already present. */
  async exportBundledFilesToServer() {
    if (!(this.client && this.online)) throw new Error('Animation server is not reachable.');
    let written = 0;
    for (const [kind, normalize] of [
      ['clips', normalizeClip],
      ['sequences', normalizeSequence],
    ]) {
      for (const entry of this.items[kind].values()) {
        if (entry.source !== 'bundled') continue;
        const data = normalize(entry.data);
        const id = this._fileIdFor(kind, data.name);
        await this.client.save(kind, id, data);
        this.items[kind].set(data.name, { data, source: 'file', id });
        written++;
      }
    }
    return written;
  }
}
