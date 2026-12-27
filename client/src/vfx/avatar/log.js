// src/vfx/avatar/log.js
//
// Shim for animama's `@/lib/logger`. The reference logger API is
// `logger.info(category, message, data)` (category first). The client logger
// (`utils/helpers.js`) only takes `(...args)`, so the category is folded into
// the message here.

import { createLogger as baseCreateLogger } from '../../utils/helpers.js';

export function createLogger(prefix) {
  const base = baseCreateLogger(prefix, 'debug');
  const withCategory = (category, message) => `${category}: ${message}`;
  return {
    debug(category, message, data) {
      base.debug(withCategory(category, message), data ?? '');
    },
    info(category, message, data) {
      base.info(withCategory(category, message), data ?? '');
    },
    warn(category, message, data) {
      base.warn(withCategory(category, message), data ?? '');
    },
    error(category, message, error) {
      base.error(withCategory(category, message), error ?? '');
    },
    milestone(category, message, data) {
      base.info(withCategory(category, message), data ?? '');
    },
  };
}
