"""chat_server.custom_anim_match - resolve [CUSTOM:...] tags to a catalog entry.

The LLM is told to copy the name from the prompt list, so the normal case is an exact
hit. Smaller models still alter case, drop the comma or translate a word, so there are
two further stages (cheap -> approximate), mirroring chat_server.animation_match:

    1. exact match on the display name or file id (case/separator-insensitive)
    2. embedding similarity (name + description) if an embedder is available
    3. conservative lexical match (token overlap / typo-level similarity)

"Better no animation than the wrong one": the lexical stage is deliberately stricter
than the one for [ANIMATION:...] tags, because a custom animation moves the whole body.
Nothing above the thresholds -> None, the tag is dropped.
"""

from __future__ import annotations

import difflib
import logging
import re
from typing import Any

from chat_server.animation_match import _EMBEDDING_MATCH_THRESHOLD
from process.llm_funcs.shared.custom_anim_catalog import CUSTOM_KINDS

logger = logging.getLogger(__name__)

__all__ = ["split_custom_query", "match_custom"]

_KIND_ALIASES = {
    "clip": "clip",
    "clips": "clip",
    "sequence": "sequence",
    "sequences": "sequence",
    "seq": "sequence",
}
_LEXICAL_OVERLAP_THRESHOLD = 0.5  # Jaccard on word sets
_LEXICAL_SIMILARITY_THRESHOLD = 0.75  # SequenceMatcher ratio (typos, missing comma)


def _norm(text: str) -> str:
    text = (text or "").lower().strip().strip("\"'`")
    text = re.sub(r"[_\-]+", " ", text)
    text = re.sub(r"[^\w\s]", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def split_custom_query(inner: str) -> tuple[str | None, str]:
    """'sequence:Look, shock, shy' -> ('sequence', 'Look, shock, shy'); 'Look' -> (None, 'Look').

    Only a leading clip/sequence word followed by a colon is read as the type, so a name
    that merely contains a colon is not cut apart."""
    head, sep, rest = (inner or "").partition(":")
    kind = _KIND_ALIASES.get(head.strip().lower()) if sep else None
    if kind and rest.strip():
        return kind, rest.strip()
    return None, (inner or "").strip()


def _candidates(
    catalog: dict[str, list[dict[str, Any]]], kind: str | None
) -> list[tuple[str, dict[str, Any]]]:
    """(kind, entry) pairs; the requested kind first, then the other (sequences before clips)."""
    order = [kind] if kind else []
    order += [k for k in ("sequence", "clip") if k not in order]
    out: list[tuple[str, dict[str, Any]]] = []
    for k in order:
        if k not in CUSTOM_KINDS:
            continue
        out.extend((k, entry) for entry in (catalog.get(k) or []))
    return out


def match_custom(
    query: str,
    catalog: dict[str, list[dict[str, Any]]] | None,
    kind: str | None = None,
    embedder: Any = None,
) -> tuple[str, str] | None:
    """Returns (kind, display_name) of the best catalog entry, or None.

    If ``kind`` is given and the catalog has a plausible entry of that kind, a lookalike
    of the other kind is never preferred - but a model that mislabels the type
    (``clip`` for a sequence name) is still understood, because the other kind is only
    searched when nothing of the requested kind matches.
    """
    query = (query or "").strip()
    if not query or not catalog:
        return None
    pool = _candidates(catalog, kind)
    if not pool:
        return None
    q = _norm(query)
    if not q:
        return None

    stages = [pool]
    if kind:  # requested kind alone first, then everything
        same = [(k, e) for k, e in pool if k == kind]
        if same and len(same) != len(pool):
            stages = [same, pool]

    for stage in stages:
        # 1. exact
        for k, entry in stage:
            if q in {_norm(entry["name"]), _norm(entry.get("id", ""))}:
                return k, entry["name"]

        # 2. embeddings
        if embedder is not None:
            try:
                import numpy as np

                texts = [query] + [
                    f"{entry['name']}. {entry.get('description', '')}".strip() for _, entry in stage
                ]
                vecs = np.asarray(embedder.encode(texts), dtype=np.float64)
                unit = vecs / np.where(
                    np.linalg.norm(vecs, axis=1, keepdims=True) == 0,
                    1.0,
                    np.linalg.norm(vecs, axis=1, keepdims=True),
                )
                sims = unit[1:] @ unit[0]
                best = int(np.argmax(sims))
                if float(sims[best]) >= _EMBEDDING_MATCH_THRESHOLD:
                    k, entry = stage[best]
                    logger.debug(
                        "[custom-match] '%s' -> %s '%s' (embedding, sim=%.2f)",
                        query,
                        k,
                        entry["name"],
                        float(sims[best]),
                    )
                    return k, entry["name"]
            except Exception as exc:
                logger.debug("[custom-match] Embedding match failed, using lexical: %s", exc, exc_info=True)

        # 3. lexical
        q_words = set(q.split())
        best_pair, best_score = None, 0.0
        for k, entry in stage:
            n = _norm(entry["name"])
            n_words = set(n.split())
            overlap = len(q_words & n_words) / max(len(q_words | n_words), 1)
            ratio = difflib.SequenceMatcher(None, q, n).ratio()
            if overlap >= _LEXICAL_OVERLAP_THRESHOLD or ratio >= _LEXICAL_SIMILARITY_THRESHOLD:
                score = max(overlap, ratio)
                if score > best_score:
                    best_pair, best_score = (k, entry["name"]), score
        if best_pair:
            logger.debug(
                "[custom-match] '%s' -> %s '%s' (lexical, score=%.2f)",
                query,
                best_pair[0],
                best_pair[1],
                best_score,
            )
            return best_pair

    logger.debug("[custom-match] '%s' -> no match", query)
    return None
