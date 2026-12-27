// src/managers/PoseClient.js
//
// REST client for the pose files of the animation server
// (GET /poses/list, PUT/DELETE /api/poses/{id}; one JSON file per pose).
// Errors are thrown as PoseError with a 'kind' so the debug menu can show
// understandable messages.

import { CONFIG } from '../../config/default.config.js';
import { apiKeyHeaders } from '../utils/apiKey.js';
import { isValidPoseId, normalizePose } from '../utils/poses.js';

export class PoseError extends Error {
  /** @param {'network'|'auth'|'notfound'|'invalid'|'server'|'timeout'} kind */
  constructor(kind, message, status = 0) {
    super(message);
    this.name = 'PoseError';
    this.kind = kind;
    this.status = status;
  }
}

const STATUS_KINDS = { 400: 'invalid', 401: 'auth', 404: 'notfound', 422: 'invalid' };

export class PoseClient {
  constructor(baseUrl = CONFIG.animationServer.baseUrl, { timeoutMs = 8000 } = {}) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.timeoutMs = timeoutMs;
  }

  /** @returns {Promise<{poses: {id:string, pose:object}[], errors: {file:string, error:string}[]}>} */
  async list() {
    const data = await this._request('GET', '/poses/list');
    const poses = (Array.isArray(data.poses) ? data.poses : [])
      .filter((entry) => isValidPoseId(entry?.id))
      .map((entry) => ({
        id: entry.id,
        pose: { ...normalizePose(entry.pose), name: entry.pose?.name || entry.id },
      }));
    return { poses, errors: Array.isArray(data.errors) ? data.errors : [] };
  }

  save(id, pose) {
    if (!isValidPoseId(id)) throw new PoseError('invalid', `Invalid pose id: ${id}`);
    const body = normalizePose(pose);
    if (!body.name) throw new PoseError('invalid', 'The pose needs a name.');
    return this._request('PUT', `/api/poses/${encodeURIComponent(id)}`, body);
  }

  remove(id) {
    if (!isValidPoseId(id)) throw new PoseError('invalid', `Invalid pose id: ${id}`);
    return this._request('DELETE', `/api/poses/${encodeURIComponent(id)}`);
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
      if (err?.name === 'AbortError')
        throw new PoseError('timeout', 'The animation server is not responding.');
      throw new PoseError('network', `Animation server unreachable (${this.baseUrl}).`);
    } finally {
      clearTimeout(timer);
    }

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      const kind = STATUS_KINDS[res.status] ?? 'server';
      throw new PoseError(kind, PoseClient._message(kind, res.status, data), res.status);
    }
    return res.json().catch(() => ({}));
  }

  static _message(kind, status, data) {
    const detail =
      typeof data?.detail === 'string'
        ? data.detail
        : Array.isArray(data?.detail)
          ? data.detail
              .map((issue) => {
                const location = Array.isArray(issue?.loc)
                  ? issue.loc.filter((part) => part !== 'body').join('.')
                  : '';
                const message = typeof issue?.msg === 'string' ? issue.msg : '';
                return [location, message].filter(Boolean).join(': ');
              })
              .filter(Boolean)
              .join('; ')
          : '';
    switch (kind) {
      case 'auth':
        return 'The API key is missing or invalid. Open the page with ?api_key=…';
      case 'notfound':
        return detail || 'That pose no longer exists.';
      case 'invalid':
        return detail || 'The server rejected the pose.';
      default:
        return detail || `Server error (${status}).`;
    }
  }
}
