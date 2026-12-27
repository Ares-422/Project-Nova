// src/utils/settings.js
//
// Small, persistent user settings for the web UI (volume, subtitles,
// quality). Separate from ConfigSystem, which overrides the developer config.
// localStorage may be missing or throw (private window, file://) - then
// the settings simply apply only for the current session.

export const SETTINGS_KEY = 'nova_ui_settings_v1';

export const SETTINGS_DEFAULTS = Object.freeze({
  volume: 1,
  muted: false,
  subtitles: true,
  subtitleScale: 1,
  quality: 'auto',
});

export class UserSettings {
  constructor(storage = defaultStorage()) {
    this.storage = storage;
    this.values = { ...SETTINGS_DEFAULTS };
    this.listeners = new Set();
    this._load();
  }

  get(key) {
    return this.values[key];
  }

  set(key, value) {
    if (!(key in SETTINGS_DEFAULTS) || this.values[key] === value) return;
    this.values[key] = value;
    this._save();
    for (const cb of this.listeners) cb(key, value, this.values);
  }

  /** Registers a listener (key, value, allValues); returns an unsubscribe function. */
  onChange(cb) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  _load() {
    try {
      const raw = this.storage?.getItem(SETTINGS_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      for (const key of Object.keys(SETTINGS_DEFAULTS)) {
        if (typeof parsed[key] === typeof SETTINGS_DEFAULTS[key]) this.values[key] = parsed[key];
      }
    } catch (_) {
      /* ignore corrupt data, defaults remain */
    }
  }

  _save() {
    try {
      this.storage?.setItem(SETTINGS_KEY, JSON.stringify(this.values));
    } catch (_) {
      /* session only */
    }
  }
}

function defaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch (_) {
    return null;
  }
}
