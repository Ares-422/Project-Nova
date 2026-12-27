// src/systems/ConfigSystem.js

import { CONFIG as DEFAULT_CONFIG } from '../../config/default.config.js';
import { createLogger, deepMerge } from '../utils/helpers.js';

const logger = createLogger('ConfigSystem', 'info');

/**
 * ConfigSystem – loads, validates, merges and stores configurations.
 * Supports:
 * - Default configuration from default.config.js
 * - Overrides from localStorage
 * - URL parameters (?key=value)
 * - Environment variables (in the Electron context)
 * - Runtime changes with persistence
 */
export class ConfigSystem {
  constructor(options = {}) {
    this.config = { ...DEFAULT_CONFIG };
    this.initialized = false;
    this.listeners = new Map(); // key -> Set of callbacks
    this.storageKey = options.storageKey || 'vrm_client_config';
    this.enableLocalStorage = options.enableLocalStorage !== false;
    this.enableUrlParams = options.enableUrlParams !== false;
  }

  /**
   * Initializes the ConfigSystem:
   * - Loads overrides from localStorage
   * - Parses URL parameters
   * - Merges everything into the final configuration
   */
  async init() {
    logger.info('Initializing ConfigSystem');

    let overrides = {};

    // 1. LocalStorage
    if (this.enableLocalStorage) {
      const stored = localStorage.getItem(this.storageKey);
      if (stored) {
        try {
          const parsed = JSON.parse(stored);
          overrides = deepMerge(overrides, parsed);
          logger.debug('Loaded config from localStorage');
        } catch (e) {
          logger.warn('Failed to parse stored config', e);
        }
      }
    }

    // 2. URL parameters
    if (this.enableUrlParams) {
      const urlOverrides = this._parseUrlParams();
      overrides = deepMerge(overrides, urlOverrides);
      if (Object.keys(urlOverrides).length) {
        logger.debug('Applied URL parameters', urlOverrides);
      }
    }

    // 3. Electron / Node.js environment variables (if present)
    if (typeof process !== 'undefined' && process.env) {
      const envOverrides = this._parseEnvVars();
      overrides = deepMerge(overrides, envOverrides);
    }

    // Merge into main configuration
    this.config = deepMerge(DEFAULT_CONFIG, overrides);

    // Validation
    this._validate();

    this.initialized = true;
    logger.info('ConfigSystem ready');
    return this.config;
  }

  /**
   * Returns the entire configuration (read-only copy)
   */
  getAll() {
    return { ...this.config };
  }

  /**
   * Returns a specific configuration value (dot-notation supported)
   * @param {string} path e.g. "audio.lipSync.ampThreshold"
   * @param {any} defaultValue
   */
  get(path, defaultValue = undefined) {
    const parts = path.split('.');
    let current = this.config;
    for (const part of parts) {
      if (current === undefined || current === null) {
        return defaultValue;
      }
      current = current[part];
    }
    return current !== undefined ? current : defaultValue;
  }

  /**
   * Sets a configuration value (optionally with persistence)
   * @param {string} path dot-notation
   * @param {any} value
   * @param {boolean} persist - store in localStorage
   */
  set(path, value, persist = false) {
    const parts = path.split('.');
    const last = parts.pop();
    let target = this.config;
    for (const part of parts) {
      if (!target[part] || typeof target[part] !== 'object') {
        target[part] = {};
      }
      target = target[part];
    }
    const oldValue = target[last];
    target[last] = value;

    if (persist) {
      this._persist();
    }

    // Notify listeners
    this._notify(path, value, oldValue);
  }

  /**
   * Sets multiple values at once
   * @param {object} updates - flat or nested object
   * @param {boolean} persist
   */
  setMultiple(updates, persist = false) {
    for (const [path, value] of Object.entries(updates)) {
      this.set(path, value, false);
    }
    if (persist) {
      this._persist();
    }
  }

  /**
   * Registers a listener for changes on a specific path
   * @param {string} path - dot-notation, e.g. "debug.enabled"
   * @param {function} callback - called with (newValue, oldValue, path)
   */
  on(path, callback) {
    if (!this.listeners.has(path)) {
      this.listeners.set(path, new Set());
    }
    this.listeners.get(path).add(callback);
  }

  /**
   * Removes a listener
   */
  off(path, callback) {
    if (this.listeners.has(path)) {
      this.listeners.get(path).delete(callback);
    }
  }

  /**
   * Stores the current configuration in localStorage
   */
  persist() {
    this._persist();
  }

  /**
   * Resets the configuration to the default values
   * @param {boolean} persist
   */
  reset(persist = true) {
    this.config = deepMerge({}, DEFAULT_CONFIG);
    if (persist) {
      this._persist();
    }
    logger.info('Config reset to defaults');
  }

  /**
   * Validates critical paths and emits warnings
   * @private
   */
  _validate() {
    // Check required paths
    const required = ['paths.vrm', 'ws.main', 'animationServer.baseUrl', 'audio.baseUrl'];

    for (const req of required) {
      const val = this.get(req);
      if (!val || (typeof val === 'string' && val.trim() === '')) {
        logger.warn(`Required config path "${req}" is missing or empty`);
      }
    }

    // Type validations
    const audioScale = this.get('audio.lipSync.ampScale');
    if (typeof audioScale !== 'number' || audioScale <= 0) {
      logger.warn(`audio.lipSync.ampScale should be a positive number, got ${audioScale}`);
    }

    const debugEnabled = this.get('debug.enabled');
    if (typeof debugEnabled !== 'boolean') {
      logger.warn('debug.enabled should be boolean');
    }
  }

  /**
   * Stores the configuration in localStorage (only values changed vs. default)
   * @private
   */
  _persist() {
    if (!this.enableLocalStorage) return;

    // Only store changed values (diff vs. DEFAULT_CONFIG)
    const diff = this._computeDiff(DEFAULT_CONFIG, this.config);
    try {
      localStorage.setItem(this.storageKey, JSON.stringify(diff));
      logger.debug('Config persisted to localStorage');
    } catch (e) {
      logger.warn('Failed to persist config', e);
    }
  }

  /**
   * Computes the difference between two objects (flat)
   * @private
   */
  _computeDiff(base, current, path = '') {
    const diff = {};
    const allKeys = new Set([...Object.keys(base || {}), ...Object.keys(current || {})]);

    for (const key of allKeys) {
      const baseVal = base?.[key];
      const curVal = current?.[key];
      const newPath = path ? `${path}.${key}` : key;

      if (typeof baseVal === 'object' && baseVal !== null && typeof curVal === 'object' && curVal !== null) {
        const nestedDiff = this._computeDiff(baseVal, curVal, newPath);
        if (Object.keys(nestedDiff).length) {
          diff[key] = nestedDiff;
        }
      } else if (baseVal !== curVal) {
        diff[key] = curVal;
      }
    }
    return diff;
  }

  /**
   * Parses URL parameters into a flat object (dot-notation supported)
   * Example: ?debug.enabled=false&audio.lipSync.ampScale=1.5
   * @private
   */
  _parseUrlParams() {
    const params = new URLSearchParams(window.location.search);
    const result = {};
    for (const [key, value] of params.entries()) {
      // Try to parse values (numbers, booleans)
      let parsedValue = value;
      if (value === 'true') parsedValue = true;
      else if (value === 'false') parsedValue = false;
      else if (!isNaN(value) && value.trim() !== '') parsedValue = parseFloat(value);

      const parts = key.split('.');
      let target = result;
      for (let i = 0; i < parts.length - 1; i++) {
        const part = parts[i];
        if (!target[part] || typeof target[part] !== 'object') {
          target[part] = {};
        }
        target = target[part];
      }
      target[parts[parts.length - 1]] = parsedValue;
    }
    return result;
  }

  /**
   * Parses environment variables (only in the Electron/Node context)
   * Convention: VRM_CONFIG__SECTION__KEY = value
   * Example: VRM_CONFIG__AUDIO__LIPSYNC__AMPTHRESHOLD = 0.003
   * @private
   */
  _parseEnvVars() {
    const result = {};
    if (typeof process === 'undefined' || !process.env) return result;

    const prefix = 'VRM_CONFIG__';
    for (const [key, value] of Object.entries(process.env)) {
      if (key.startsWith(prefix)) {
        const path = key.slice(prefix.length).toLowerCase().split('__');
        let target = result;
        for (let i = 0; i < path.length - 1; i++) {
          const part = path[i];
          if (!target[part]) target[part] = {};
          target = target[part];
        }
        const last = path[path.length - 1];
        let parsed = value;
        if (value === 'true') parsed = true;
        else if (value === 'false') parsed = false;
        else if (!isNaN(value) && value.trim() !== '') parsed = parseFloat(value);
        target[last] = parsed;
      }
    }
    return result;
  }

  /**
   * Notifies all listeners for a path
   * @private
   */
  _notify(path, newValue, oldValue) {
    if (this.listeners.has(path)) {
      for (const cb of this.listeners.get(path)) {
        try {
          cb(newValue, oldValue, path);
        } catch (e) {
          logger.error(`Error in config listener for ${path}`, e);
        }
      }
    }
    // Also wildcard listeners for all changes
    if (this.listeners.has('*')) {
      for (const cb of this.listeners.get('*')) {
        try {
          cb(path, newValue, oldValue);
        } catch (e) {
          logger.error('Error in wildcard config listener', e);
        }
      }
    }
  }

  /**
   * Returns a readable representation of the current configuration (for debug)
   */
  inspect() {
    return JSON.stringify(this.config, null, 2);
  }

  dispose() {
    this.listeners.clear();
    logger.info('ConfigSystem disposed');
  }
}

// Singleton instance for the entire app (optional)
let instance = null;

export function getConfigSystem() {
  if (!instance) {
    instance = new ConfigSystem();
  }
  return instance;
}
