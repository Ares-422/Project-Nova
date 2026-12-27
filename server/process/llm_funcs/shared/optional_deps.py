"""
optional_deps – Explicit detection of optional dependencies.

No ``try/except ImportError`` fallback; instead ``importlib.util.find_spec``.
"""

from __future__ import annotations

import importlib.util
from typing import Any


def has_module(name: str) -> bool:
    """Check whether a module is importable."""
    return importlib.util.find_spec(name) is not None


def has_faiss_stack() -> bool:
    """True if faiss and sentence_transformers are available."""
    return has_module("faiss") and has_module("sentence_transformers")


def has_certifi() -> bool:
    """True if certifi is installed."""
    return has_module("certifi")


def load_certifi_ca_bundle() -> str | None:
    """Return the certifi CA path or None."""
    if not has_certifi():
        return None
    import certifi

    return certifi.where()


def load_faiss_stack() -> tuple[Any, Any]:
    """
    Load faiss and SentenceTransformer.

    Raises:
        ImportError: If the packages are missing.
    """
    import faiss
    from sentence_transformers import SentenceTransformer

    return faiss, SentenceTransformer


def get_torch_device() -> str:
    """Automatically determine the best available torch device ('cuda'
    or 'cpu') for SentenceTransformer instances (vector_store.py,
    semantic_knowledge.py).

    Central, single source of truth for this decision (analogous
    to asr_client/client.py#_is_cuda_available - same principle, here
    for the memory embeddings instead of ASR).
    """
    if not has_module("torch"):
        return "cpu"
    import torch

    return "cuda" if torch.cuda.is_available() else "cpu"
