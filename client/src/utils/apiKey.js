// src/utils/apiKey.js
//
// Shared access to the optional API key (the server's NOVA_API_KEY).
// Sources: URL parameter ?api_key=... (remembered in localStorage afterwards)
// or localStorage 'nova_api_key'. Without a key everything stays unchanged.
//
// The functions take their environment as parameters so they can be tested
// without a browser (tests/apiKey.test.js).

export const API_KEY_STORAGE = 'nova_api_key';
export const API_KEY_HEADER = 'X-API-Key';

export function getApiKey(search = globalThis.location?.search ?? '', storage = safeStorage()) {
  try {
    const fromUrl = new URLSearchParams(search).get('api_key');
    if (fromUrl) {
      storage?.setItem(API_KEY_STORAGE, fromUrl);
      return fromUrl;
    }
    return storage?.getItem(API_KEY_STORAGE) || '';
  } catch (_) {
    return '';
  }
}

/** Appends the key as ?api_key=... to a (WebSocket) URL, if present. */
export function withApiKey(url, key = getApiKey()) {
  if (!key) return url;
  const u = new URL(url);
  u.searchParams.set('api_key', key);
  return u.toString();
}

/** HTTP headers for fetch(); empty if no key is configured. */
export function apiKeyHeaders(key = getApiKey()) {
  return key ? { [API_KEY_HEADER]: key } : {};
}

function safeStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch (_) {
    return null; // access can throw in private windows/sandboxes
  }
}
