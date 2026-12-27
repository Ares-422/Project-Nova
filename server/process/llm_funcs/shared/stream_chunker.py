"""shared/stream_chunker.py – Tag-aware streaming chunker.

The idea is taken 1:1 from riko_project (server/llm/stream_chunker.py) and
adapted to Nova's tag syntax: there `<expr:name>`/`<emote:name>`, here
`[EMOTION:...]`/`[EXPRESSION:...]`/`[ANIMATION:...]` (see
shared/output_tags.py). The underlying problem and the solution are identical:

Without this chunker one would either (a) wait for the complete LLM response
before TTS can even start (Nova's previous behavior -
see chat_server/core.py#generate_and_play, called only AFTER
ai_system.chat() has fully returned), or (b) naively cut at every
space/character (sounds broken - chopped word fragments at
TTS). This chunker collects tokens and emits a piece exactly when it ends at a
sentence boundary AND no tag would be cut in the middle.

Invariants (analogous to riko_project, here against `[`/`]` instead of `<`/`>`):
  * NEVER cuts an incomplete `[...]` tag
  * NEVER cuts in the middle of a paired Drama-3 word tag
    (`<whisper>...</whisper>` etc.): a cut between open and
    close would give the TTS an orphaned tag
  * min/max lengths are measured on the SPEAKABLE text (tags
    subtracted) - otherwise a tag-heavy chunk could smuggle through a tiny
    TTS fragment like "Ah,", and leading tags could otherwise
    eat up the length budget and force a cut mid-sentence
  * sentence-ending punctuation counts only if whitespace/end follows
    (decimals like "3.5" and abbreviations mid-token never split)
  * a boundary is searched ANYWHERE in the buffer (not only at the end), so a
    delta like "on, y" must not miss the comma
  * forced max-length cuts jump back to the last soft
    punctuation (a pause at a comma sounds natural), otherwise to the
    last word boundary - never mid-word

Public surface:
    stream_chunks(token_iterable) -> Iterator[str]
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Iterator

from .output_tags import DRAMA_WORD_TAGS, WORD_TAG_RE

# Sentence ends - ONLY these trigger a "natural" cut.
TERMS = (".", "!", "?", "…")
# Soft punctuation - only for emergency cuts at max length.
SOFT_CUT_TERMS = (",", ";", ":") + TERMS

# First chunk: small minimum, so that a short, COMPLETE opening
# sentence goes out immediately (low time-to-first-audio). Subsequent chunks wait
# longer, because playback after chunk 0 is always faster than generation.
FIRST_MIN_LEN = 8
REST_MIN_LEN = 20
# Forced cut at the latest here (measured on speakable text), no matter
# whether a sentence boundary is in sight - prevents an LLM without any
# punctuation from filling the whole buffer before anything is ever said.
MAX_LEN = 220

# A complete tag: `[WORD:any content without ]]`. For the pure
# "is a tag currently open?" check a simple bracket counter is enough,
# here additionally with an `output_tags.ANY_TAG_RE`-compatible pattern for the
# length calculation on speakable text.
_TAG_RE = re.compile(r"\[[^\[\]]{0,120}\]|" + WORD_TAG_RE.pattern, re.IGNORECASE)

# Drama-3 word tags (paired): count opening/closing separately, plus a
# tag that arrived unfinished at the buffer end ("<whis" mid token stream).
_WORD_OPEN_RE = re.compile(r"<(?:" + "|".join(DRAMA_WORD_TAGS) + r")>", re.IGNORECASE)
_WORD_CLOSE_RE = re.compile(r"</(?:" + "|".join(DRAMA_WORD_TAGS) + r")>", re.IGNORECASE)
_PARTIAL_WORD_TAG_RE = re.compile(r"</?([a-z]*)$", re.IGNORECASE)

_SENTENCE_END_RE = re.compile(
    r"[.!?…]"  # sentence-ending characters
    r"['\"”’]?"  # optional closing quotes after it
    r"(?=\s|$)"  # only if whitespace or end follows
)
_SOFT_CUT_RE = re.compile(r"[,;:.!?…]" r"['\"”’]?" r"(?=\s|$)")


def _speakable(text: str) -> str:
    """Text without tags - basis for ALL length measurements (see invariants)."""
    return _TAG_RE.sub("", text)


def _has_unclosed_bracket(text: str) -> bool:
    """True if the buffer currently ends in the middle of an open `[...]`
    OR a word tag at the end is still incomplete ("<whis")."""
    last_open = text.rfind("[")
    last_close = text.rfind("]")
    if last_open > last_close:
        return True
    partial = _PARTIAL_WORD_TAG_RE.search(text)
    return bool(partial) and any(tag.startswith(partial.group(1).lower()) for tag in DRAMA_WORD_TAGS)


def _has_open_word_tag(text: str) -> bool:
    """True if more word tags were opened than closed."""
    return len(_WORD_OPEN_RE.findall(text)) > len(_WORD_CLOSE_RE.findall(text))


def _has_unclosed_tag(text: str) -> bool:
    """True if `text` ends in the middle of an open tag: `[...]` or a
    not-yet-closed `<whisper>...` pair."""
    return _has_unclosed_bracket(text) or _has_open_word_tag(text)


def _find_cut_point(buf: str, min_speakable_len: int) -> int:
    """Searches for the latest position of a sentence end in `buf` whose left
    side (measured as speakable) is at least `min_speakable_len` long.
    Returns -1 if no matching boundary exists."""
    best = -1
    for m in _SENTENCE_END_RE.finditer(buf):
        cut = m.end()
        # Do not jump over open tags to the right of the cut point - we
        # do not want to cut in the middle of a tag that begins AFTER the
        # sentence end but is not yet closed.
        if _has_unclosed_tag(buf[:cut]):
            continue
        if len(_speakable(buf[:cut])) >= min_speakable_len:
            best = cut
    return best


def _force_cut_point(buf: str) -> int:
    """Emergency cut at MAX_LEN: back to the last soft punctuation,
    otherwise to the last word boundary - never mid-word."""
    m_best = None
    for m in _SOFT_CUT_RE.finditer(buf):
        if not _has_unclosed_tag(buf[: m.end()]):
            m_best = m
    if m_best is not None:
        return m_best.end()

    # No soft punctuation found - last word boundary outside
    # a tag.
    for i in range(len(buf) - 1, 0, -1):
        if buf[i] == " " and not _has_unclosed_tag(buf[:i]):
            return i + 1
    return len(buf)  # found nothing better - the whole buffer goes out


def stream_chunks(tokens: Iterable[str]) -> Iterator[str]:
    """Takes an iterator of LLM text deltas (e.g.
    ``ai_client.get_streaming_response(messages)``) and continuously yields
    ready-to-speak chunks (text including any contained
    ``[EMOTION:...]``/``[EXPRESSION:...]``/``[ANIMATION:...]`` tags as well as
    Drama-3 direction cues and word tags).

    Every yielded chunk is cut at a sentence boundary (or, in an
    emergency, at MAX_LEN) and never contains an incomplete tag. A
    word-tag pair stays together until it is closed (or the stream ends).
    """
    buf = ""
    first = True

    for token in tokens:
        buf += token

        if _has_unclosed_bracket(buf):
            continue  # keep collecting first, the tag must finish first
        # An open word tag does NOT block the whole buffer: sentences before it
        # may go out - _find_cut_point() rejects cuts inside the pair.

        min_len = FIRST_MIN_LEN if first else REST_MIN_LEN
        cut = _find_cut_point(buf, min_len)
        if cut != -1:
            yield buf[:cut].strip()
            buf = buf[cut:]
            first = False
            continue

        if len(_speakable(buf)) >= MAX_LEN and not _has_unclosed_bracket(buf):
            cut = _force_cut_point(buf)
            if cut > 0:
                yield buf[:cut].strip()
                buf = buf[cut:]
                first = False

    tail = buf.strip()
    if tail:
        yield tail


if __name__ == "__main__":
    # Standalone self-test: python -m process.llm_funcs.shared.stream_chunker
    # (from server/) - needs no external dependencies.

    def _tokenize(text: str) -> list[str]:
        """Simulates streaming by splitting into small, irregular pieces
        (real LLM deltas rarely arrive cleanly word by word)."""
        pieces, i = [], 0
        while i < len(text):
            n = 1 if (i % 3 == 0) else 3
            pieces.append(text[i : i + n])
            i += n
        return pieces

    cases = [
        (
            "[EMOTION:calm 0.7][EXPRESSION:happy 0.8]Hello there. How are you doing today?",
            2,  # expected minimum number of chunks (sentence 1 + sentence 2)
        ),
        (
            "[EMOTION:calm 0.7]Hello there. <whisper>Come a little closer. "
            "I have a secret.</whisper> Did you hear me?",
            2,  # "Hello there." + the contiguous <whisper> pair
        ),
        (
            "[EMOTION:surprised 0.7]\n[EXPRESSION:relaxed 0.6]Well, well, well. "
            "Look what the cat dragged in. [ANIMATION:waving] How's life "
            "been treating you?",
            3,
        ),
        ("Short sentence.", 1),
        ("A sentence without any punctuation " * 20, 1),  # forces a MAX_LEN cut
    ]

    print("[stream_chunker self-test]")
    for text, min_expected_chunks in cases:
        chunks = list(stream_chunks(_tokenize(text)))
        rebuilt = "".join(chunks)
        # No character loss: concatenated (without the .strip() whitespace
        # at the seams) the original text must come back out.
        assert rebuilt.replace(" ", "") == text.replace(" ", ""), (
            f"Characters lost!\n  original={text!r}\n  rebuilt={rebuilt!r}"
        )
        assert all(not _has_unclosed_tag(c) for c in chunks), "open tag in a chunk!"
        ok = len(chunks) >= min_expected_chunks
        print(
            f"  {len(chunks)} chunk(s) [{'OK' if ok else 'EXPECTED >= ' + str(min_expected_chunks)}]: {chunks}"
        )

    print("[stream_chunker self-test] done")
