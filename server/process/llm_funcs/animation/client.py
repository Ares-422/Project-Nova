# process/animation_func/animation_client.py
"""
Client for the external Mixamo/VRMA animation server (port 8002).
Provides animation discovery, playback and prompt hints for the LLM.
Animations are triggered synchronously with audio start (optional delay).
"""

import logging
import threading
import time

import httpx

from config_hub.config_hub import HUB

logger = logging.getLogger(__name__)


DEFAULT_URL = HUB.get_service_url("animation_server", default="http://localhost:8002")
DEFAULT_CACHE_TTL_SECONDS: float = 30.0
PROMPT_MAX_ANIMATIONS: int = 25
HEALTH_CHECK_TIMEOUT_SECONDS: float = 2.0
PLAY_SEMAPHORE_LIMIT: int = 5

__all__ = ["AnimationClient"]


class AnimationClient:
    """
    Communicates with the animation server on port 8002.
    Thread-safe: play_animation() can fire-and-forget with delay=0.
    """

    def __init__(self, base_url: str = DEFAULT_URL, timeout: float = 5.0):
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        self._cache: list[str] = []
        self._cache_ts: float = 0.0
        self._cache_ttl: float = DEFAULT_CACHE_TTL_SECONDS
        self._algorithm_registry = None
        self._play_semaphore = threading.Semaphore(PLAY_SEMAPHORE_LIMIT)
        self._http_client = httpx.Client(timeout=timeout)

    def set_algorithm_registry(self, registry) -> None:
        """Optionally stores a reference to the algorithm registry."""
        self._algorithm_registry = registry

    # ------------------------------------------------------------------ #
    #  Availability                                                        #
    # ------------------------------------------------------------------ #

    def is_available(self) -> bool:
        """Quick health check (2 s timeout)."""
        try:
            r = self._http_client.get(f"{self.base_url}/health", timeout=HEALTH_CHECK_TIMEOUT_SECONDS)
            return r.status_code == 200
        except httpx.HTTPError as exc:
            logger.debug("[animation] Health check failed: %s", exc)
            return False

    # ------------------------------------------------------------------ #
    #  Animation discovery                                                  #
    # ------------------------------------------------------------------ #

    def invalidate_cache(self) -> None:
        """Clears the animation cache (e.g. after a server restart)."""
        self._cache = []
        self._cache_ts = 0.0

    def close(self) -> None:
        self._http_client.close()

    def get_available_animations(self, force_refresh: bool = False) -> list[str]:
        """
        Fetches the animation list from the server and caches it for _cache_ttl seconds.
        Returns an empty list on error (cache is cleared).
        """
        now = time.time()
        if not force_refresh and self._cache and (now - self._cache_ts) < self._cache_ttl:
            return self._cache

        try:
            r = self._http_client.get(f"{self.base_url}/animations/list", timeout=self.timeout)
            r.raise_for_status()
            data = r.json()
            self._cache = [a["name"] for a in data.get("animations", [])]
            self._cache_ts = now
            logger.info(f"[AnimationClient] {len(self._cache)} animations available: {self._cache}")
        except (httpx.HTTPError, httpx.InvalidURL, ValueError, KeyError, TypeError, AttributeError) as e:
            logger.warning(f"[AnimationClient] Could not fetch animation list: {e}")
            self.invalidate_cache()

        return self._cache

    # ------------------------------------------------------------------ #
    #  Playback                                                             #
    # ------------------------------------------------------------------ #

    def play_animation(
        self,
        animation_name: str | None = None,
        animation_url: str | None = None,
        delay_ms: int = 0,
    ) -> bool:
        """
        Plays an animation.

        Args:
            animation_name: Name such as 'wave', 'idle', 'dance' (from the animation list).
            animation_url:  Direct URL (FBX/VRMA) – alternative to name.
            delay_ms:       Delay in milliseconds (for audio sync).
                            Runs in a daemon thread, does not block.

        Returns:
            True if the request was dispatched (no proof of success when delay > 0).
        """
        if not animation_name and not animation_url:
            logger.warning("[AnimationClient] Neither name nor url provided.")
            return False

        if animation_name and self._cache and animation_name not in self._cache:
            logger.warning(f"[AnimationClient] Animation '{animation_name}' not in cached list")

        payload: dict = {}
        if animation_name:
            payload["animation_name"] = animation_name
        if animation_url:
            payload["animation_url"] = animation_url

        def _send():
            acquired = False
            try:
                if delay_ms > 0:
                    self._play_semaphore.acquire()
                    acquired = True
                    time.sleep(delay_ms / 1000.0)
                r = self._http_client.post(
                    f"{self.base_url}/play",
                    json=payload,
                    timeout=self.timeout,
                )
                if r.status_code == 200:
                    logger.info(f"[AnimationClient] ▶ {animation_name or animation_url}")
                else:
                    logger.warning(f"[AnimationClient] /play {r.status_code}: {r.text[:120]}")
            except Exception as exc:
                logger.error(f"[AnimationClient] play_animation error: {exc}", exc_info=True)
            finally:
                if acquired:
                    self._play_semaphore.release()

        if delay_ms > 0:
            t = threading.Thread(target=_send, daemon=True, name="anim-trigger")
            t.start()
            return True
        else:
            _send()
            return True

    def stop(self) -> bool:
        """Stops the running animation on the server."""
        try:
            r = self._http_client.post(f"{self.base_url}/stop", timeout=self.timeout)
            return r.status_code == 200
        except (httpx.HTTPError, httpx.InvalidURL) as e:
            logger.warning(f"[AnimationClient] stop() error: {e}")
            return False

    # ------------------------------------------------------------------ #
    #  LLM prompt helper                                                   #
    # ------------------------------------------------------------------ #

    def get_prompt_section(self) -> str:
        """
        Returns the animation section that is inserted into the system prompt.
        Empty if no animations are available or the server is offline.
        """
        animations = self.get_available_animations()
        if not animations:
            return ""

        # Max. 25 animations in the prompt (to prevent token explosion)
        shown = animations[:PROMPT_MAX_ANIMATIONS]
        anim_list = ", ".join(f'"{a}"' for a in shown)
        more_hint = (
            f" (+ {len(animations) - PROMPT_MAX_ANIMATIONS} more)"
            if len(animations) > PROMPT_MAX_ANIMATIONS
            else ""
        )

        return (
            f"\n\n### Available body animations ###\n"
            f"You can trigger a full-body animation by adding the key 'animation' "
            f"to your JSON response.\n"
            f"Available{more_hint}: {anim_list}\n"
            f"Choose an animation that fits the emotional tone of your reply. "
            f"Omit 'animation' if no gesture makes sense. "
            f"Only ONE animation per reply.\n"
            f'Example: {{"text": "Let me show you!", '
            f'"expression": "happy", "animation": "wave"}}'
        )
