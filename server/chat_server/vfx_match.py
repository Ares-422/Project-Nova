"""Resolve free LLM descriptions to known Scene, Particle and Avatar VFX ids.

The catalog itself is loaded by process.llm_funcs.shared.vfx_catalog (the
loader lives there because the prompt builder also needs it and must NOT
import from chat_server - see the module docstring there). Only the matching
stays here; load_vfx_catalog is merely re-exported.
"""

from __future__ import annotations

import logging
import re
from difflib import SequenceMatcher
from typing import Any

from chat_server.animation_match import match_animation
from process.llm_funcs.shared.vfx_catalog import VFX_SYSTEMS, load_vfx_catalog

logger = logging.getLogger(__name__)

__all__ = ["VFX_SYSTEMS", "load_vfx_catalog", "match_vfx"]

_GENERIC_WORDS = {
    "a",
    "an",
    "the",
    "of",
    "for",
    "to",
    "with",
    "and",
    "her",
    "his",
    "their",
    "avatar",
    "character",
    "effect",
    "effects",
    "vfx",
    "show",
    "make",
    "add",
    "use",
    "give",
    "create",
    "please",
    "scene",
    "particle",
    "particles",
}


def _tokens(text: str) -> set[str]:
    return {
        token
        for token in re.findall(r"[a-z0-9]+", text.lower())
        if token not in _GENERIC_WORDS and len(token) > 1
    }


def match_vfx(
    query: str,
    system: str,
    catalog: dict[str, list[dict[str, str]]],
    embedder: Any = None,
) -> str | None:
    """Resolve a short LLM description to a known effect id in one system."""
    system = (system or "").lower()
    query = (query or "").strip()
    entries = catalog.get(system, [])
    if system not in VFX_SYSTEMS or not query or not entries:
        return None

    query_normalized = " ".join(_tokens(query))
    for entry in entries:
        if query.lower() in {entry["id"].lower(), entry["label"].lower()}:
            return entry["id"]

    candidates = [
        {
            "name": entry["id"],
            "description": entry["description"],
            "tags": [entry["label"]],
        }
        for entry in entries
    ]
    aliases = {entry["id"]: f"{entry['label']}. {entry['description']}" for entry in entries}
    if embedder is not None:
        matched = match_animation(query, candidates, embedder, aliases=aliases)
        if matched:
            return matched

    query_tokens = _tokens(query)
    if not query_tokens:
        return None

    best_id = None
    best_score = 0.0
    for entry in entries:
        searchable = f"{entry['id']} {entry['label']} {entry['description']}"
        searchable_tokens = _tokens(searchable)
        overlap = len(query_tokens & searchable_tokens) / len(query_tokens)
        phrase_similarity = SequenceMatcher(
            None,
            query_normalized,
            " ".join(_tokens(f"{entry['label']} {entry['description']}")),
        ).ratio()
        score = max(overlap, phrase_similarity)
        if score > best_score:
            best_id, best_score = entry["id"], score

    return best_id if best_score >= 0.34 else None
