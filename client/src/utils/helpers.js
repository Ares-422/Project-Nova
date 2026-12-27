// src/utils/helpers.js

/**
 * Generates a random number between min and max (inclusive)
 */
export function rand(min, max) {
  return min + Math.random() * (max - min);
}

/**
 * Clamps a value to an interval
 */
export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Linear interpolation
 */
export function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Resolves paths correctly for both web (client root) and overlay (client/overlay/)
 */
export function resolvePath(relativePath) {
  // Detect if we're in the overlay by checking the current script's path or document location
  const isOverlay =
    window.location.pathname.includes('/overlay/') || window.location.pathname.includes('\\overlay\\');
  if (isOverlay) {
    // If we're in overlay, go up one directory
    return `../${relativePath.replace(/^\.\//, '')}`;
  }
  return relativePath;
}

/**
 * Load a JSON file
 */
export async function loadJSON(url) {
  const response = await fetch(resolvePath(url));
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} loading ${url}`);
  }
  return response.json();
}

/**
 * Logger factory
 */
export function createLogger(moduleName, level = 'info') {
  const levels = { debug: 0, info: 1, warn: 2, error: 3 };
  const current = levels[level] ?? 1;

  return {
    debug: (...args) => {
      if (current <= 0) console.debug(`[${moduleName}]`, ...args);
    },
    info: (...args) => {
      if (current <= 1) console.info(`[${moduleName}]`, ...args);
    },
    warn: (...args) => {
      if (current <= 2) console.warn(`[${moduleName}]`, ...args);
    },
    error: (...args) => {
      if (current <= 3) console.error(`[${moduleName}]`, ...args);
    },
  };
}

/**
 * Debounce function
 */
export function debounce(func, wait) {
  let timeout;
  return function executedFunction(...args) {
    const later = () => {
      clearTimeout(timeout);
      func(...args);
    };
    clearTimeout(timeout);
    timeout = setTimeout(later, wait);
  };
}

/**
 * Throttle function
 */
export function throttle(func, limit) {
  let inThrottle;
  return function (...args) {
    if (!inThrottle) {
      func(...args);
      inThrottle = true;
      setTimeout(() => (inThrottle = false), limit);
    }
  };
}

/**
 * Deep merge of objects
 */
export function deepMerge(target, source) {
  const output = { ...target };
  if (isObject(target) && isObject(source)) {
    Object.keys(source).forEach((key) => {
      if (isObject(source[key])) {
        if (!(key in target)) {
          output[key] = source[key];
        } else {
          output[key] = deepMerge(target[key], source[key]);
        }
      } else {
        output[key] = source[key];
      }
    });
  }
  return output;
}

function isObject(item) {
  return item && typeof item === 'object' && !Array.isArray(item);
}

/**
 * Formats time in ms
 */
export function formatTime(seconds) {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
