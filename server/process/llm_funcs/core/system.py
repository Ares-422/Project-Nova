"""
core/system.py – AISystem: dependency wiring and lifecycle.

The former llm_system.py was a god object (673 lines, 7+ responsibilities
in one class). Split into:
    - core/system.py            (this module): init/wiring, lifecycle
    - core/chat_loop.py          (ChatLoopMixin): chat orchestration (blocking)
    - core/streaming_chat_loop.py (StreamingChatLoopMixin): streaming variant
    - core/prompt_builder.py     (PromptBuilderMixin): system prompt assembly
    - core/history.py            (HistoryMixin): conversation history persistence
    - core/animation_cache.py    (AnimationCache): animation name cache

AISystem itself stays ONE class (composed via mixins) instead of being split
into multiple composed objects - this keeps the behavior (self. accesses,
method calls) 1:1 identical to the previous version and minimizes the risk of
this refactoring. A true composition (separate HistoryManager/PromptBuilder
instances instead of mixins) is a sensible next step, but a larger, riskier
change than this pure structural rework.
"""

from __future__ import annotations

import logging
import shutil
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Any

from config_hub.config_hub import HUB

from ..ai.client import AIClient
from ..memory.session import MemorySession
from ..shared.beat_registry import load_asset_registry, load_beat_config
from ..shared.custom_anim_catalog import empty_custom_catalog, load_custom_animation_catalog
from ..shared.models import SystemConfigs
from ..shared.motion_tags import MotionConfig, load_motion_config
from ..shared.vfx_catalog import VFX_SYSTEMS, load_vfx_catalog
from .animation_cache import AnimationCache
from .chat_loop import ChatLoopMixin
from .history import HistoryMixin, get_history_file_path
from .prompt_builder import PromptBuilderMixin
from .streaming_chat_loop import StreamingChatLoopMixin

logger = logging.getLogger("ai_system")

__all__ = ["AISystem", "AnimationCache", "get_history_file_path"]


class AISystem(ChatLoopMixin, StreamingChatLoopMixin, PromptBuilderMixin, HistoryMixin):
    """Main AI system. All configurations are INJECTED."""

    def __init__(self, configs: SystemConfigs):
        self.configs = configs
        self.is_initialized = False
        self.initialization_error = None
        self.memory_session: MemorySession | None = None
        self.ai_client: AIClient | None = None

        # VFX catalog (scene/particle/avatar) - lazily loaded and cached, since
        # it feeds both the system prompt (all effects to the LLM) and the
        # tag matching (chat_server), and reading the manifests
        # is expensive.
        self._vfx_catalog: dict[str, Any] | None = None
        # Custom clips/sequences are edited while the server runs (Animations tab), so this
        # catalog is re-read after a short TTL instead of being cached for good.
        self._custom_catalog: dict[str, list] | None = None
        self._custom_catalog_loaded_at: float = 0.0

        # Thread-safe debug state
        self._debug_lock = threading.Lock()
        self._debug_state = {
            "last_prompt": "",
            "last_base_prompt": "",
            "last_memories": [],
            "last_rag_context": "",
            "last_lorebook": "",
            "last_semantic_context": "",
            "last_ai_response": "",
            "last_api_request": None,
        }

        # Fix 6: session boundary — everything persisted BEFORE this point
        # belongs to an earlier session and is not sent to the API as the
        # ongoing conversation history (only via
        # memory recall with a relevance threshold, see Fix 3/4).
        self._session_started_at: str = datetime.now().isoformat()

        # Animation Cache
        anim_cfg = configs.system_config.get("animation_server", {})
        anim_url = anim_cfg.get("url") or HUB.get_service_url(
            "animation_server", default="http://localhost:8002"
        )
        anim_max_retries = anim_cfg.get("max_retries", 3)
        self._animation_cache = AnimationCache(
            server_url=anim_url,
            cache_ttl=anim_cfg.get("cache_ttl", 300),
            fail_cooldown=anim_cfg.get("fail_cooldown", 60),
            max_retries=anim_max_retries,
        )
        threading.Thread(target=self._animation_cache.get, daemon=True).start()

        self._init_system()

    def _update_debug_state(self, **kwargs):
        """Thread-safe update of the debug state."""
        with self._debug_lock:
            for k, v in kwargs.items():
                if k in self._debug_state:
                    self._debug_state[k] = v

    def _init_system(self):
        try:
            cfg = self.configs

            # 1. AI Client Setup
            api_cfg = cfg.system_config.get("api", {"provider": "github-ai", "model": "openai/gpt-4o-mini"})
            if not api_cfg.get("model"):
                api_cfg["model"] = cfg.char_config.get("model", "openai/gpt-4o-mini")
            self.ai_client = AIClient(config=api_cfg)

            # 2. History and the three-tier conversation memory
            general_cfg = cfg.system_config.get("general", {})
            if general_cfg.get("history_file"):
                cfg.char_config["history_file"] = general_cfg.get("history_file")
            self.history_file = get_history_file_path(cfg.char_config, cfg.project_root)

            stale_history = self.load_conversation_history()
            optimization_cfg = cfg.system_config.get("optimization", {})
            memory_cfg = cfg.system_config.get("memory", {})
            store_name = memory_cfg.get("db_file", "memory/nova_memory.sqlite3")
            store_path = Path(cfg.project_root) / store_name
            core_card_name = memory_cfg.get("core_card_file", "memory/core_card.txt")
            core_card_path = Path(cfg.project_root) / core_card_name
            lorebook_name = optimization_cfg.get("lorebook_file", "character_files/character/Lorebook.json")
            lorebook_path = Path(cfg.project_root) / lorebook_name
            self.memory_session = MemorySession(
                store_path=store_path,
                ai_client=self.ai_client,
                lorebook_path=lorebook_path,
                core_card_path=core_card_path,
                max_messages=int(optimization_cfg.get("rolling_window_messages", 16)),
                evict_messages=int(optimization_cfg.get("rolling_window_evict_messages", 6)),
                extract_every_turns=int(memory_cfg.get("extract_every_turns", 8)),
                semantic_enabled=bool(memory_cfg.get("semantic", False)),
                semantic_model_name=str(
                    memory_cfg.get("semantic_model", "sentence-transformers/all-MiniLM-L6-v2")
                ),
                note_limit=int(memory_cfg.get("note_limit", 300)),
                note_retrieval_limit=int(memory_cfg.get("retrieval_limit", 3)),
                note_min_score=float(memory_cfg.get("min_score", 0.45)),
                semantic_min_score=float(memory_cfg.get("semantic_min_score", 0.58)),
                utility_model=str(memory_cfg.get("utility_model", "") or ""),
                notepad_enabled=bool(memory_cfg.get("notepad", True)),
                notepad_path=Path(cfg.project_root)
                / memory_cfg.get("notepad_file", "memory/session_notepad.json"),
                notepad_max_lines=int(memory_cfg.get("notepad_max_lines", 15)),
                prompt_budget_chars=int(memory_cfg.get("prompt_budget_chars", 1400)),
                episodes_enabled=bool(memory_cfg.get("episodes", True)),
            )
            if stale_history:
                self._archive_previous_history()
                self.memory_session.seed(stale_history)
                logger.info(
                    "[init] Loaded %d messages from the previous run as 'earlier session' context (not live history). "
                    "History file: %s",
                    len(stale_history),
                    self.history_file,
                )

            self.is_initialized = True
            logger.debug("[init] AISystem initialized successfully.")
        except Exception as e:
            self.initialization_error = str(e)
            logger.error(f"[error] Init error: {e}", exc_info=True)

    @property
    def _animation_names(self) -> list:
        return self._animation_cache.get()

    def get_vfx_catalog(self) -> dict[str, list]:
        """VFX catalog (scene/particle/avatar: list of {id,label,description}).

        Lazily loaded from the client manifests (see shared/vfx_catalog.py)
        and then cached. Never raises - on errors the respective
        system entry stays empty, and the prompt then says "no effects available".
        """
        if self._vfx_catalog is None:
            try:
                self._vfx_catalog = load_vfx_catalog(Path(self.configs.project_root))
            except Exception as exc:  # catalog errors must never stop the chat
                logger.warning("[vfx] Could not load catalog: %s", exc, exc_info=True)
                self._vfx_catalog = {system: [] for system in VFX_SYSTEMS}
        return self._vfx_catalog

    _CUSTOM_CATALOG_TTL_SECONDS = 5.0

    def get_custom_catalog(self) -> dict[str, list]:
        """Custom animations ({"clip": [...], "sequence": [...]}, see
        shared/custom_anim_catalog.py). Re-read from disk at most every few seconds so
        that a clip saved in the editor is available to the LLM without a restart.
        Never raises."""
        now = time.monotonic()
        if (
            self._custom_catalog is None
            or now - self._custom_catalog_loaded_at > self._CUSTOM_CATALOG_TTL_SECONDS
        ):
            try:
                self._custom_catalog = load_custom_animation_catalog(Path(self.configs.project_root))
            except Exception as exc:  # catalog errors must never stop the chat
                logger.warning("[custom] Could not load catalog: %s", exc, exc_info=True)
                self._custom_catalog = empty_custom_catalog()
            self._custom_catalog_loaded_at = now
        return self._custom_catalog

    def get_beat_mode(self):
        """(BeatConfig, Choreographer) when beats.yaml has `enabled: true`, else None (old behaviour).

        beats.yaml is mtime-cached, so the switch works without a restart. Never raises."""
        try:
            root = Path(self.configs.project_root)
            cfg = load_beat_config(root)
            if not cfg.enabled:
                return None
            if getattr(self, "_choreographer", None) is None:
                from chat_server.choreographer import (
                    Choreographer,
                )  # lazy: chat_server imports process, not the reverse at module level

                poses_dir = root / "server_animation" / "poses"
                poses = {p.stem for p in poses_dir.glob("*.json")} if poses_dir.is_dir() else None
                rel = str(cfg.section("metrics").get("jsonl") or "")
                self._choreographer = Choreographer(
                    cfg,
                    load_asset_registry(root),
                    available_poses=poses,
                    metrics_path=(root / "server" / rel) if rel else None,
                )
            self._choreographer.cfg = cfg  # hot-reload of probabilities
            self._choreographer.assets = load_asset_registry(root)  # mtime cached
            return cfg, self._choreographer
        except Exception as exc:
            logger.warning("[beats] beat mode unavailable, using classic tags: %s", exc, exc_info=True)
            return None

    def get_motion_config(self) -> MotionConfig:
        """Allowed [MOTION:...] names (motion_tags.yaml, mtime-cached by the ConfigHub)."""
        return load_motion_config()

    # ------------------------------------------------------------------ #
    #  Utilities & Delegations                                            #
    # ------------------------------------------------------------------ #

    def get_memory_stats(self) -> dict[str, Any]:
        return self.memory_session.stats() if self.memory_session else {"window_messages": 0}

    def get_embedder(self):
        """Sentence embedder of the memory store, or None (semantic memory off/unavailable).

        Used by the chat server for semantic animation matching. Never raises.
        """
        if not self.memory_session:
            return None
        try:
            return self.memory_session.get_embedder()
        except Exception as exc:
            logger.debug("[memory] No embedder available: %s", exc, exc_info=True)
            return None

    def _previous_history_path(self) -> Path:
        """conversation_history.json -> conversation_history.previous.json"""
        hist = Path(self.history_file)
        return hist.with_name(f"{hist.stem}.previous{hist.suffix}")

    def _archive_previous_history(self) -> None:
        """Keep a copy of the last run's history before the new session overwrites the file.

        Best effort: a failed backup must never stop the system from starting.
        """
        try:
            src = Path(self.history_file)
            if src.is_file():
                shutil.copy2(src, self._previous_history_path())
        except OSError as exc:
            logger.warning("[history] Could not archive previous history: %s", exc)

    def health_check(self) -> dict[str, Any]:
        ai_ok = bool(getattr(self.ai_client, "client", None))
        memory_status = {"status": "ok" if self.memory_session else "unavailable"}
        return {
            "initialized": self.is_initialized,
            "initialization_error": self.initialization_error,
            "ai_client": "ok" if ai_ok else "unavailable",
            "memory": memory_status,
        }

    def close(self) -> None:
        if self.memory_session:
            try:
                self.memory_session.close()
            except Exception as e:
                logger.error(f"[close] Memory system: {e}", exc_info=True)

        if self.ai_client:
            try:
                self.ai_client.close()
            except Exception as e:
                logger.error(f"[close] AI client: {e}", exc_info=True)
