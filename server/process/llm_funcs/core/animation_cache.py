"""
core/animation_cache.py – Thread-safe cache for animation names.

Extracted from the former llm_system.py (god object). Instantiated by
core/system.py and exposed via AISystem._animation_names.
"""

from __future__ import annotations

import logging
import threading
import time

import httpx

logger = logging.getLogger("ai_system")


class AnimationCache:
    """Thread-safe cache for animation names. Configuration injected."""

    def __init__(
        self,
        server_url: str,
        cache_ttl: int = 300,
        fail_cooldown: int = 60,
        max_retries: int = 3,
    ):
        self._server_url = server_url
        self._cache_ttl = cache_ttl
        self._fail_cooldown = fail_cooldown
        self._max_retries = max_retries

        self._lock = threading.Lock()
        self._names: list = []
        self._ts: float = 0.0
        self._fail_count = 0
        self._permanent_fail = False
        self._ready = threading.Event()

    def get(self) -> list:
        if self._permanent_fail:
            return []
        now = time.time()
        with self._lock:
            if (now - self._ts) < self._cache_ttl and self._names:
                return self._names.copy()
            if self._fail_count > 0 and (now - self._ts) < self._fail_cooldown:
                return self._names.copy()

        new_names = self._fetch()
        with self._lock:
            if new_names:
                self._names = new_names
                self._ts = now
                self._fail_count = 0
                self._permanent_fail = False
                logger.info(f"[AnimCache] {len(new_names)} animations loaded")
            else:
                self._fail_count += 1
                self._ts = now
                if self._fail_count >= self._max_retries:
                    self._permanent_fail = True
                    logger.warning(f"[AnimCache] Server unreachable after {self._max_retries} attempts.")
            self._ready.set()
            return self._names.copy()

    def _fetch(self) -> list:
        try:
            r = httpx.get(f"{self._server_url}/animations/list", timeout=2.0)
            data = r.json() if r.status_code == 200 else {}
            items = data.get("animations", []) if isinstance(data, dict) else []
            entries: list[dict] = []
            for item in items:
                # The animation server already provides the full
                # manifest per entry under "manifest" (see server_animation/server.py,
                # /animations/list) - incl. "description" and "tags". This
                # was previously discarded here (only "name" was adopted),
                # so neither the prompt nor the semantic matching
                # (chat_server/animation_match.py) ever saw anything other than the
                # bare file name. Now
                # description/tags are carried along, if present.
                if isinstance(item, str):
                    name = item
                    manifest = None
                elif isinstance(item, dict) and "name" in item:
                    name = str(item["name"])
                    manifest = item.get("manifest") if isinstance(item.get("manifest"), dict) else None
                else:
                    continue
                # idle_ animations are meant only for the client-side random pool,
                # not selectable by the LLM via animation_name.
                if name.startswith("idle_"):
                    continue
                entry = {"name": name}
                if manifest:
                    if manifest.get("description"):
                        entry["description"] = str(manifest["description"])
                    if manifest.get("tags"):
                        entry["tags"] = [str(t) for t in manifest["tags"]]
                entries.append(entry)
            return entries
        except (httpx.HTTPError, httpx.InvalidURL, ValueError, KeyError, TypeError, AttributeError) as exc:
            logger.debug(f"[AnimCache] Fetch failed: {exc}")
            return []

    def wait_for_ready(self, timeout: float = 10.0) -> bool:
        return self._ready.wait(timeout=timeout)
