// src/managers/MemoryClient.js
//
// REST client for the memory inspector of the main chat server (GET/POST/PATCH/DELETE /memory...).
// Same structure as ChatClient: errors are thrown as MemoryError with a 'kind' so the UI
// can show understandable messages.

import { CONFIG } from '../../config/default.config.js';
import { apiKeyHeaders } from '../utils/apiKey.js';

export class MemoryError extends Error {
  /** @param {'network'|'auth'|'notfound'|'invalid'|'busy'|'unavailable'|'server'|'timeout'} kind */
  constructor(kind, message, status = 0) {
    super(message);
    this.name = 'MemoryError';
    this.kind = kind;
    this.status = status;
  }
}

const STATUS_KINDS = { 401: 'auth', 404: 'notfound', 422: 'invalid', 429: 'busy', 503: 'unavailable' };

export class MemoryClient {
  constructor(baseUrl = CONFIG.endpoints.chatServerHttp, { timeoutMs = 8000 } = {}) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.timeoutMs = timeoutMs;
  }

  /** Everything the inspector shows: stats, core_card, notes, notepad, episodes, last_retrieval. */
  load() {
    return this._request('GET', '/memory');
  }

  /** @returns {Promise<{id:number}>} */
  addNote({ kind = 'fact', text, when = null }) {
    const body = { kind, text: (text ?? '').trim() };
    if (when && when.trim()) body.when = when.trim();
    return this._request('POST', '/memory/notes', body);
  }

  editNote(id, text) {
    return this._request('PATCH', `/memory/notes/${encodeURIComponent(id)}`, { text: (text ?? '').trim() });
  }
  deleteNote(id) {
    return this._request('DELETE', `/memory/notes/${encodeURIComponent(id)}`);
  }
  deleteNotepadEntry(index) {
    return this._request('DELETE', `/memory/notepad/${encodeURIComponent(index)}`);
  }
  deleteEpisode(id) {
    return this._request('DELETE', `/memory/episodes/${encodeURIComponent(id)}`);
  }

  async _request(method, path, body) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    let res;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...apiKeyHeaders() },
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
    } catch (err) {
      if (err?.name === 'AbortError') throw new MemoryError('timeout', 'The memory request timed out.');
      throw new MemoryError('network', `The chat server is unreachable (${this.baseUrl}).`);
    } finally {
      clearTimeout(timer);
    }

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      const kind = STATUS_KINDS[res.status] ?? 'server';
      throw new MemoryError(kind, MemoryClient._message(kind, res.status, data), res.status);
    }
    return res.json().catch(() => ({}));
  }

  static _message(kind, status, data) {
    const detail = typeof data?.detail === 'string' ? data.detail : '';
    switch (kind) {
      case 'auth':
        return 'The API key is missing or invalid. Open the page with ?api_key=…';
      case 'notfound':
        return detail || 'That entry no longer exists.';
      case 'invalid':
        return detail || 'That text was not accepted.';
      case 'busy':
        return 'The server is busy. Please try again shortly.';
      case 'unavailable':
        return 'The memory system is still starting.';
      default:
        return `Server error (HTTP ${status}).`;
    }
  }
}
