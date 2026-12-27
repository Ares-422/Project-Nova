"""chat_server.animation_match – Semantic matching for [ANIMATION:<term>] tags.

The LLM writes a free-form term (e.g. "wave", "lean forward",
"pat head") instead of an exact animation name - this is intentional,
because "must be exactly one of N strings" tends to cause more hallucinations
in smaller/faster LLMs than "roughly describe what you want to do".
This function handles matching that term to a real name.

--- Embedding text != returned name (adopted from riko_project,
server/llm/semantic_picker.py + pickers.py) ----------------------------
For the embedding similarity, the bare, normalized animation name is NOT
compared with the query; instead, a richer "embedding text" per animation
is used:

    1. animation_aliases.NOVA_ANIMATION_ALIASES[name], if present
       (hand-curated DE/EN synonyms, see there - mainly for cases where the
       manifest description alone is not enough or the LLM tags in English
       while the manifest is German).
    2. otherwise automatically from the manifest: description + tags (e.g.
       "Winken" + "geste, freundlich") - now passed through via AnimationCache
       (see core/animation_cache.py); previously discarded.
    3. otherwise the normalized name as a last fallback (old behavior).

In EVERY case the real animation name is returned - the embedding text
ONLY influences which candidate counts as the nearest.

Order of attempts (cheap -> expensive, robust -> approximate):
    1. Exact match (case/separator-insensitive) - the normal case,
       when the LLM simply takes a name from the prompt list.
    2. Embedding cosine similarity via the sentence transformer that the
       memory system has already loaded for FAISS (see
       AISystem.get_embedder()) - understands semantic proximity, now
       against the richer embedding texts above instead of just
       the bare file name.
    3. Lexical fallback (no embedder available/disabled, or
       similarity below threshold): word overlap + sequence similarity
       against the NAME (not the alias text - this is about typos/
       formatting variants of the real name, not semantic proximity).
No match above the respective threshold -> `fallback` (default: None,
tag is discarded - see utils.parse_llm_output). `fallback` can be set
so that, as in riko_project, a safe default animation is always played
instead of none at all.
"""

from __future__ import annotations

import difflib
import logging
import re
from collections.abc import Sequence
from typing import Any

from chat_server.animation_aliases import NOVA_ANIMATION_ALIASES

logger = logging.getLogger(__name__)

# Empirical values. Because the embedding text is now richer (alias
# or manifest description+tags instead of the bare file name), the same
# threshold now matches more precisely instead of just "something similar" -
# readjust if needed, see animation_aliases.py for per-name fine tuning.
_EMBEDDING_MATCH_THRESHOLD = 0.35
_LEXICAL_MATCH_THRESHOLD = 0.35

_PREFIX_RE = re.compile(r"^(gesture|emotion|idle|anim)_")


def _normalize(s: str) -> str:
    s = (s or "").lower().strip()
    s = _PREFIX_RE.sub("", s)
    s = s.replace("_", " ").replace("-", " ")
    return re.sub(r"\s+", " ", s).strip()


def _names_from(known: Sequence[str | dict]) -> list[str]:
    names = [
        (item if isinstance(item, str) else item.get("name", ""))
        for item in known
        if isinstance(item, (str, dict))
    ]
    return [n for n in names if n]


def _embed_text_for(item: str | dict, aliases: dict) -> str:
    """Builds the text used for the embedding of ONE animation.

    Priority: alias override > manifest (description+tags) > name.
    The returned animation name is independent of this - see the
    module docstring.
    """
    name = item if isinstance(item, str) else item.get("name", "")
    if name in aliases:
        return aliases[name]

    if isinstance(item, dict):
        parts = []
        if item.get("description"):
            parts.append(str(item["description"]))
        tags = item.get("tags")
        if tags:
            parts.extend(str(t) for t in tags)
        if parts:
            return ", ".join(parts)

    return _normalize(name)


def match_animation(
    query: str,
    known_animations: Sequence[str | dict],
    embedder: Any = None,
    fallback: str | None = None,
    aliases: dict | None = None,
) -> str | None:
    """Finds the semantically nearest known animation name for `query`.

    Args:
        query: Free text from the [ANIMATION:...] tag.
        known_animations: List of known animations (strings, or dicts
            with "name"/"description"/"tags"), e.g. AISystem._animation_names.
        embedder: Optional sentence-transformer object with .encode(list[str])
            -> vectors (e.g. via AISystem.get_embedder()). None if
            FAISS/embeddings are disabled - then only the lexical fallback is used.
        fallback: Returned when no match is above the threshold
            (instead of None). Idea from riko_project: always prefer a
            safe default animation (e.g. an "idle_generic" equivalent)
            over none at all. Default None = Nova's previous behavior
            ("better no animation than the wrong one") is preserved
            as long as nobody explicitly passes a fallback.
        aliases: Optional alias dict (name -> synonym string) for the
            embedding. Default: animation_aliases.NOVA_ANIMATION_ALIASES.

    Returns:
        Known animation name, `fallback`, or None.
    """
    query = (query or "").strip()
    names = _names_from(known_animations)
    if not query or not names:
        return fallback

    if aliases is None:
        aliases = NOVA_ANIMATION_ALIASES

    q_norm = _normalize(query)

    # 1. Exact match
    for n in names:
        if _normalize(n) == q_norm:
            return n

    # 2. Embedding similarity against alias/manifest text (not the bare name)
    if embedder is not None:
        try:
            import numpy as np

            embed_texts = [_embed_text_for(item, aliases) for item in known_animations if _names_from([item])]
            texts = [query] + embed_texts
            vecs = np.asarray(embedder.encode(texts), dtype=np.float64)
            q_vec, cand_vecs = vecs[0], vecs[1:]
            q_unit = q_vec / (np.linalg.norm(q_vec) or 1.0)
            sims = [float(np.dot(q_unit, cv / (np.linalg.norm(cv) or 1.0))) for cv in cand_vecs]
            best_i = int(np.argmax(sims))
            if sims[best_i] >= _EMBEDDING_MATCH_THRESHOLD:
                logger.debug(
                    f"[anim-match] '{query}' -> '{names[best_i]}' "
                    f"(embedding, sim={sims[best_i]:.2f}, against='{embed_texts[best_i]}')"
                )
                return names[best_i]
        except Exception as exc:
            logger.debug(f"[anim-match] Embedding match failed, using lexical fallback: {exc}", exc_info=True)

    # 3. Lexical fallback (against the NAME, not the alias text -
    # this is about typos/format variants of the real name)
    best_name, best_score = None, 0.0
    q_words = set(q_norm.split())
    for n in names:
        n_norm = _normalize(n)
        n_words = set(n_norm.split())
        overlap = len(q_words & n_words) / max(len(q_words | n_words), 1)
        seq_ratio = difflib.SequenceMatcher(None, q_norm, n_norm).ratio()
        score = max(overlap, seq_ratio)
        if score > best_score:
            best_name, best_score = n, score

    if best_score >= _LEXICAL_MATCH_THRESHOLD:
        logger.debug(f"[anim-match] '{query}' -> '{best_name}' (lexical, score={best_score:.2f})")
        return best_name

    logger.debug(f"[anim-match] '{query}' -> no match above threshold (best score={best_score:.2f})")
    return fallback


if __name__ == "__main__":
    # A/B self-test, idea taken 1:1 from the __main__ of
    # riko_project/server/llm/pickers.py: shows, for a set of expected queries,
    # whether the alias/manifest text (new) matches better than the bare
    # name (old). No real embedder needed for the lexical part, but more
    # meaningful with one (e.g. python -c "from sentence_transformers
    # import SentenceTransformer; ..." and pass embedder=model).
    _known = [
        {"name": "gesture_waving", "description": "Waving", "tags": ["gesture", "friendly"]},
        {"name": "gesture_salute", "description": "Saluting", "tags": ["gesture", "salute"]},
        {"name": "gesture_thumbsup", "description": "Thumbs up", "tags": ["gesture", "approval"]},
        {"name": "gesture_laughing", "description": "Laughing", "tags": ["gesture", "happy"]},
    ]
    _cases = [
        ("greeting_shake_hands", "gesture_waving"),
        ("wave hello", "gesture_waving"),
        ("thumbs up", "gesture_thumbsup"),
        ("laugh", "gesture_laughing"),
        ("completely unknown word", None),
    ]
    print("[anim-match self-test] (purely lexical, without embedder)")
    for query, expected in _cases:
        got = match_animation(query, _known, embedder=None)
        mark = "OK" if got == expected else f"EXPECTED {expected!r}"
        print(f"  {query!r:30} -> {got!r:20} [{mark}]")
