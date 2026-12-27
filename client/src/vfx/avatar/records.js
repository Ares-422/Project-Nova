// src/vfx/avatar/records.js
//
// 1:1 port from animama (`@/lib/records.ts`) - type guards for unknown values
// such as parsed JSON objects.

/** A non-null object that is not an array, e.g. a parsed JSON object. */
export function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Any non-null object, arrays included. */
export function isNonNullObject(value) {
  return typeof value === 'object' && value !== null;
}
