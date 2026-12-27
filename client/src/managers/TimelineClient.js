// src/managers/TimelineClient.js
//
// REST client for the clip / sequence files of the animation server
// (GET /timeline/{kind}/list, PUT/DELETE /api/timeline/{kind}/{id}; one JSON file per item).
// kind = 'clips' | 'sequences'. Errors are thrown as TimelineError with a 'kind'.

import { CONFIG } from '../../config/default.config.js';
import { apiKeyHeaders } from '../utils/apiKey.js';

export const FILE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export class TimelineError extends Error {
  /** @param {'network'|'auth'|'invalid'|'notfound'|'toolarge'|'server'|'timeout'} kind */
  constructor(kind, message, status = 0) {
    super(message);
    this.name = 'TimelineError';
    this.kind = kind;
    this.status = status;
  }
}

const STATUS_KINDS = { 400: 'invalid', 401: 'auth', 404: 'notfound', 413: 'toolarge', 422: 'invalid' };

export class TimelineClient {
  constructor(baseUrl = CONFIG.animationServer.baseUrl, { timeoutMs = 8000, fetchImpl = null } = {}) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.timeoutMs = timeoutMs;
    this.fetchImpl = fetchImpl;
  }

  /** @returns {Promise<{items:{id:string,data:object}[], errors:{file:string,error:string}[]}>} */
  async list(kind) {
    const data = await this._request('GET', `/timeline/${kind}/list`);
    const items = (Array.isArray(data.items) ? data.items : []).filter(
      (e) => FILE_ID_PATTERN.test(e?.id ?? '') && e.data && typeof e.data === 'object',
    );
    return { items, errors: Array.isArray(data.errors) ? data.errors : [] };
  }

  save(kind, id, data) {
    if (!FILE_ID_PATTERN.test(id)) throw new TimelineError('invalid', `Invalid file id: ${id}`);
    return this._request('PUT', `/api/timeline/${kind}/${encodeURIComponent(id)}`, data);
  }

  remove(kind, id) {
    if (!FILE_ID_PATTERN.test(id)) throw new TimelineError('invalid', `Invalid file id: ${id}`);
    return this._request('DELETE', `/api/timeline/${kind}/${encodeURIComponent(id)}`);
  }

  async _request(method, path, body) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    const doFetch = this.fetchImpl ?? fetch;
    let res;
    try {
      res = await doFetch(`${this.baseUrl}${path}`, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...apiKeyHeaders() },
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
    } catch (err) {
      if (err?.name === 'AbortError')
        throw new TimelineError('timeout', 'The animation server is not responding.');
      throw new TimelineError('network', `Animation server unreachable (${this.baseUrl}).`);
    } finally {
      clearTimeout(timer);
    }

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      const kind = STATUS_KINDS[res.status] ?? 'server';
      throw new TimelineError(kind, TimelineClient._message(kind, res.status, data), res.status);
    }
    return res.json().catch(() => ({}));
  }

  static _message(kind, status, data) {
    const detail = typeof data?.detail === 'string' ? data.detail : '';
    switch (kind) {
      case 'auth':
        return 'The API key is missing or invalid. Open the page with ?api_key=…';
      case 'toolarge':
        return 'The file is too large (max 2 MB).';
      case 'notfound':
        return detail || 'File not found on the server.';
      case 'invalid':
        return detail || 'The server rejected the file.';
      default:
        return `Server error (HTTP ${status}).${detail ? ` ${detail}` : ''}`;
    }
  }
}
