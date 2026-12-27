// src/systems/debug/shared.js
// Logger and the list of eye expressions.

import { CONFIG } from '../../../config/default.config.js';
import { createLogger } from '../../utils/helpers.js';

export const logger = createLogger('DebugSystem', CONFIG.debug.logLevel);

export const EYE_EXPRESSION_NAMES = new Set([
  'blink',
  'blinkleft',
  'blinkright',
  'blinkl',
  'blinkr',
  'wink',
  'winkleft',
  'winkright',
  'winkl',
  'winkr',
  'lookup',
  'lookdown',
  'lookleft',
  'lookright',
  'lookupleft',
  'lookupright',
  'lookdownleft',
  'lookdownright',
  'lookcenter',
  'lookaway',
]);

export function isEyeControlExpression(name) {
  const normalized = String(name)
    .replace(/[^a-z0-9]/gi, '')
    .toLowerCase();
  return (
    EYE_EXPRESSION_NAMES.has(normalized) ||
    /^fcleye(?:blink|close|halfclose|look|roll|squint|narrow|wide|widen|open)/.test(normalized) ||
    /^eyes?(?:lid|blink|close|open|squint|narrow|widen|wide|roll|look)/.test(normalized)
  );
}
