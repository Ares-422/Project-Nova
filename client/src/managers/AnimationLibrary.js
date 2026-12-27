// src/managers/AnimationLibrary.js
//
// Lists the animation files (.fbx / .vrma) in client/src/animations for the debug menu.
// Primary source: the animation server (GET /animations/files, scans the folder).
// Fallback: the directory listing of the static dev server (http-server) for ./src/animations/.

import { CONFIG } from '../../config/default.config.js';

const TYPES = { fbx: 'mixamo', vrma: 'vrma' };

export function animationTypeOf(fileName) {
  const ext = String(fileName).split('.').pop().toLowerCase();
  return TYPES[ext] ?? null;
}

/** Extracts animation file names from an auto-index HTML page. */
export function parseDirectoryListing(html) {
  const names = new Set();
  for (const match of String(html).matchAll(/href="([^"?#]+)"/gi)) {
    let name;
    try {
      name = decodeURIComponent(match[1]).split('/').filter(Boolean).pop();
    } catch (_) {
      continue;
    }
    if (name && animationTypeOf(name)) names.add(name);
  }
  return [...names];
}

const byName = (a, b) => a.file.localeCompare(b.file, 'en', { sensitivity: 'base' });

export class AnimationLibrary {
  constructor({
    serverUrl = CONFIG.animationServer.baseUrl,
    folderUrl = './src/animations/',
    timeoutMs = 6000,
  } = {}) {
    this.serverUrl = serverUrl.replace(/\/+$/, '');
    this.folderUrl = folderUrl.endsWith('/') ? folderUrl : `${folderUrl}/`;
    this.timeoutMs = timeoutMs;
  }

  /** @returns {Promise<{url:string, file:string, type:'mixamo'|'vrma'}[]>} */
  async list() {
    let serverError = null;
    try {
      const data = await this._getJson(`${this.serverUrl}/animations/files`);
      const files = (Array.isArray(data.files) ? data.files : [])
        .filter((f) => typeof f?.file === 'string' && animationTypeOf(f.file))
        .map((f) => ({ file: f.file, type: animationTypeOf(f.file) }));
      if (files.length) return this._withUrls(files);
    } catch (err) {
      serverError = err;
    }

    try {
      const html = await this._getText(this.folderUrl);
      const files = parseDirectoryListing(html).map((file) => ({ file, type: animationTypeOf(file) }));
      if (files.length) return this._withUrls(files);
    } catch (_) {
      // handled below
    }

    throw new Error(
      serverError
        ? `Could not list animations: animation server unreachable (${this.serverUrl}) and no folder listing at ${this.folderUrl}.`
        : `No .fbx/.vrma files found (${this.serverUrl}/animations/files and ${this.folderUrl}).`,
    );
  }

  _withUrls(files) {
    return files.sort(byName).map((f) => ({ ...f, url: `${this.folderUrl}${encodeURIComponent(f.file)}` }));
  }

  async _getJson(url) {
    const res = await this._fetch(url);
    return res.json();
  }

  async _getText(url) {
    const res = await this._fetch(url);
    return res.text();
  }

  async _fetch(url) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res;
    } finally {
      clearTimeout(timer);
    }
  }
}
