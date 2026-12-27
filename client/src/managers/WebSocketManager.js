// src/managers/WebSocketManager.js

import { CONFIG } from '../../config/default.config.js';
import { createLogger } from '../utils/helpers.js';

const logger = createLogger('WebSocketManager', CONFIG.debug.logLevel);

/**
 * Returns the optional API key (NOVA_API_KEY of the server).
 * Sources: URL parameter ?api_key=... (then remembered in localStorage)
 * or localStorage 'nova_api_key'. Without a key the URL stays unchanged.
 */
function getApiKey() {
  try {
    const fromUrl = new URLSearchParams(window.location.search).get('api_key');
    if (fromUrl) {
      localStorage.setItem('nova_api_key', fromUrl);
      return fromUrl;
    }
    return localStorage.getItem('nova_api_key') || '';
  } catch (_) {
    return '';
  }
}

function withApiKey(url) {
  const key = getApiKey();
  if (!key) return url;
  const u = new URL(url);
  u.searchParams.set('api_key', key);
  return u.toString();
}

export class WebSocketManager {
  constructor() {
    this.sockets = new Map();
    this.reconnectBaseDelay = CONFIG.ws.reconnectBaseDelay;
    this.maxReconnectDelay = CONFIG.ws.maxReconnectDelay;
    this.messageHandlers = new Map();
    this.statusListeners = new Set();
  }

  connect(key, url, onMessage, onOpen = null, onError = null, onClose = null, attempt = 0) {
    if (this.sockets.has(key)) {
      this.disconnect(key);
    }

    logger.info(`Connecting WebSocket ${key} to ${url}`);
    this._notifyStatus('connecting', attempt, 0);

    const ws = new WebSocket(withApiKey(url));
    // A single, shared state object: both the onclose handler and
    // disconnect() read/write the same reference. Previously manualClose was
    // kept as a separate closure variable, while disconnect() only set a copy
    // on the map entry - the onclose handler never saw any of it.
    const state = {
      ws,
      url,
      reconnectTimer: null,
      manualClose: false,
      reconnectAttempt: attempt,
    };

    const scheduleReconnect = () => {
      // An old socket must not open another connection after a replacement
      // socket has already been started. Otherwise multiple clients could be
      // registered with the VRM server and play every audio twice.
      if (this.sockets.get(key) !== state) return;
      if (state.reconnectTimer) clearTimeout(state.reconnectTimer);
      const retryInMs = Math.min(
        this.reconnectBaseDelay * 1.5 ** state.reconnectAttempt,
        this.maxReconnectDelay,
      );
      this._notifyStatus('closed', state.reconnectAttempt, retryInMs);
      state.reconnectTimer = setTimeout(() => {
        if (this.sockets.get(key) !== state) return;
        logger.info(`Reconnecting WebSocket ${key} after ${retryInMs}ms`);
        this.connect(key, url, onMessage, onOpen, onError, onClose, state.reconnectAttempt + 1);
      }, retryInMs);
    };

    ws.onopen = (event) => {
      logger.info(`WebSocket ${key} connected`);
      state.reconnectAttempt = 0;
      this._notifyStatus('open', 0, 0);
      if (onOpen) onOpen(event);
    };

    ws.onmessage = (event) => {
      if (onMessage) {
        onMessage(event);
      }
      // Also trigger registered handlers by type
      try {
        const data = JSON.parse(event.data);
        if (data.type && this.messageHandlers.has(data.type)) {
          const handlers = this.messageHandlers.get(data.type);
          for (const handler of handlers) {
            handler(data, key);
          }
        }
      } catch (e) {
        // Not JSON or invalid
      }
    };

    ws.onerror = (event) => {
      logger.error(`WebSocket ${key} error`, event);
      if (onError) onError(event);
    };

    ws.onclose = (event) => {
      logger.warn(`WebSocket ${key} closed, code: ${event.code}`);
      if (onClose) onClose(event);
      if (!state.manualClose && this.sockets.get(key) === state) {
        scheduleReconnect();
      }
    };

    this.sockets.set(key, state);
  }

  disconnect(key) {
    const entry = this.sockets.get(key);
    if (entry) {
      entry.manualClose = true;
      if (entry.reconnectTimer) {
        clearTimeout(entry.reconnectTimer);
      }
      if (
        entry.ws &&
        (entry.ws.readyState === WebSocket.OPEN || entry.ws.readyState === WebSocket.CONNECTING)
      ) {
        entry.ws.close();
      }
      this.sockets.delete(key);
      logger.info(`WebSocket ${key} disconnected`);
    }
  }

  disconnectAll() {
    for (const key of this.sockets.keys()) {
      this.disconnect(key);
    }
  }

  onStatusChange(listener) {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  _notifyStatus(status, attempt, retryInMs) {
    const event = { status, attempt, retryInMs };
    for (const listener of this.statusListeners) listener(event);
  }

  send(key, data) {
    const entry = this.sockets.get(key);
    if (entry && entry.ws && entry.ws.readyState === WebSocket.OPEN) {
      const message = typeof data === 'string' ? data : JSON.stringify(data);
      entry.ws.send(message);
      return true;
    }
    logger.warn(`Cannot send to ${key}, socket not open`);
    return false;
  }

  isConnected(key) {
    const entry = this.sockets.get(key);
    return entry && entry.ws && entry.ws.readyState === WebSocket.OPEN;
  }

  onMessageType(type, handler) {
    if (!this.messageHandlers.has(type)) {
      this.messageHandlers.set(type, []);
    }
    this.messageHandlers.get(type).push(handler);
  }

  offMessageType(type, handler) {
    if (this.messageHandlers.has(type)) {
      const handlers = this.messageHandlers.get(type);
      const index = handlers.indexOf(handler);
      if (index !== -1) {
        handlers.splice(index, 1);
      }
    }
  }

  getConnectionState(key) {
    const entry = this.sockets.get(key);
    if (!entry) return 'disconnected';
    switch (entry.ws.readyState) {
      case WebSocket.CONNECTING:
        return 'connecting';
      case WebSocket.OPEN:
        return 'open';
      case WebSocket.CLOSING:
        return 'closing';
      case WebSocket.CLOSED:
        return 'closed';
      default:
        return 'unknown';
    }
  }

  dispose() {
    this.disconnectAll();
    this.messageHandlers.clear();
    this.statusListeners.clear();
    logger.info('WebSocketManager disposed');
  }
}
