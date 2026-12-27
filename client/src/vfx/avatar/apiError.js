// src/vfx/avatar/apiError.js
//
// Reduced shim for animama's `@/lib/errors/apiError`. The reference translates
// backend codes via i18n; the client has no i18n catalogs for these codes, so
// the texts stay in their original wording. This is only used for guide/warning
// texts, not for visual behavior.

/** Text for an error: `detail` is secondary technical text, if present. */
export function uncodedErrorText(message, fallback) {
  return message
    ? { message, detail: null }
    : { message: fallback, detail: message };
}

/** A line for places that show a single string: message, then detail. */
export function apiErrorLine({ message, detail }) {
  return detail ? `${message} — ${detail}` : message;
}

/** A line for an error outside a coded range. */
export function failureLine(error, fallback) {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return apiErrorLine(uncodedErrorText(message ? message : null, fallback));
}
