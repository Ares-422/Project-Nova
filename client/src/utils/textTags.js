// src/utils/textTags.js
//
// Client-side counterpart to server/process/llm_funcs/shared/output_tags.py
// (strip_tags). Purely defensive: the server already sends `audio_text` as
// tag-free text (chat_server/utils.py::parse_llm_output builds speak_text
// WITHOUT [EMOTION:...]/[EXPRESSION:...]/[ANIMATION:...] tags, and exactly
// this text goes as TTS input to the speech synthesis AND as audio_text
// in the WS payload to the client - so tags never reach the TTS).
//
// This module is an additional safety net on the client side: if a tag
// nevertheless ends up in the text through a future server bug, a different
// code path or a manually assembled message, this ensures that at least the
// subtitle display (SubtitleManager) never shows raw tags.
const ANY_TAG_RE =
  /\[EMOTION:[a-zA-Z_]+\s+[01](?:\.\d+)?\]|\[EXPRESSION:[a-zA-Z_]+\s+[01](?:\.\d+)?\]|\[ANIMATION:[^\]]+\]|\[MOTION:[^\]]+\]/g;

export function stripTags(text) {
  if (!text) return '';
  return text
    .replace(ANY_TAG_RE, '')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}
