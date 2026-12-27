// src/managers/ChatClient.js
//
// Sends text input from the web UI to the main chat server (POST /message,
// port 9000). The reply does NOT come back here; as always it arrives via the
// VRM server/WebSocket as a start_animation (audio + subtitles + gestures).

import { CONFIG } from '../../config/default.config.js';
import { apiKeyHeaders } from '../utils/apiKey.js';

export class ChatError extends Error {
  /** @param {'network'|'auth'|'busy'|'empty'|'server'|'timeout'} kind */
  constructor(kind, message) {
    super(message);
    this.name = 'ChatError';
    this.kind = kind;
  }
}

export class ChatClient {
  constructor(baseUrl = CONFIG.endpoints.chatServerHttp, { timeoutMs = 8000, source = 'web_ui' } = {}) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.timeoutMs = timeoutMs;
    this.source = source;
  }

  /**
   * @param {string} text
   * @returns {Promise<string>} message_id
   * @throws {ChatError}
   */
  async send(text) {
    const trimmed = (text ?? '').trim();
    if (!trimmed) throw new ChatError('empty', 'Enter a message first.');

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    let res;
    try {
      res = await fetch(`${this.baseUrl}/message`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...apiKeyHeaders() },
        body: JSON.stringify({ text: trimmed, source: this.source }),
        signal: ctrl.signal,
      });
    } catch (err) {
      if (err?.name === 'AbortError') {
        throw new ChatError('timeout', 'The chat server timed out.');
      }
      throw new ChatError('network', `The chat server is unreachable (${this.baseUrl}). Is it running?`);
    } finally {
      clearTimeout(timer);
    }

    if (res.status === 401) {
      throw new ChatError('auth', 'The API key is missing or invalid. Open the page with ?api_key=…');
    }
    if (res.status === 429) {
      throw new ChatError('busy', 'The server is busy. Please try again shortly.');
    }
    if (!res.ok) {
      throw new ChatError('server', `Server error (HTTP ${res.status}).`);
    }
    const data = await res.json().catch(() => ({}));
    return data.message_id ?? '';
  }
}
