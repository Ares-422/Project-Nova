# process/vrm_func/vrm_ping.py
"""
Sends lip sync + expression + optional Mixamo/VRMA animation
to the VRM trigger server (port 8000).
"""

import io
import logging
import sys
from pathlib import Path

import requests

# Standalone test below (if __name__ == "__main__") - if run
# directly, the project root itself must be added to sys.path so that
# config_hub is importable (same pattern as in vrm_server.py). On a
# normal import via main_chat.py/asr_client this is already handled by their
# own bootstrap, and this block is then a no-op.
if __name__ == "__main__":
    _this_project_root = Path(__file__).resolve().parents[3]
    if str(_this_project_root) not in sys.path:
        sys.path.insert(0, str(_this_project_root))

try:
    from process.llm_funcs.config.loader import PROJECT_ROOT as CFG_PROJECT_ROOT
    from process.llm_funcs.config.loader import load_yaml_config
except ImportError:
    try:
        from ..llm_funcs.config.loader import PROJECT_ROOT as CFG_PROJECT_ROOT
        from ..llm_funcs.config.loader import load_yaml_config
    except ImportError:
        CFG_PROJECT_ROOT = None
        load_yaml_config = None

from config_hub.config_hub import HUB
from config_hub.security import auth_headers

logger = logging.getLogger(__name__)

if sys.platform == "win32":
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")
    sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding="utf-8")

_PROJECT_ROOT = Path(CFG_PROJECT_ROOT) if CFG_PROJECT_ROOT else Path(__file__).resolve().parents[3]


def _load_vrm_config() -> dict:
    if load_yaml_config:
        return load_yaml_config("vrm_ping_config.yaml", env_var="VRM_CONFIG_PATH")
    return {}


_vrm_cfg = _load_vrm_config()

VRM_TALK_URL = (
    _vrm_cfg.get("endpoint") or HUB.get_service_url("vrm_server", default="http://localhost:8000")
).rstrip("/") + "/talk"
REQUEST_TIMEOUT = _vrm_cfg.get("timeout", 5)


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------
def vrm_talk(
    aud_path: str,
    expression: str,
    audio_text: str,
    audio_duration: float,
    *,
    emotion: str | None = None,
    emotion_intensity: float | None = None,
    # ── Animation sync (new, see chat_server/core.py#generate_and_play) ──
    # List of {"type": "expression"|"animation"|"vfx"|"motion"|"custom"|"pose", "name": str,
    # "at_seconds": float, "intensity": float|None, "system": str|None,
    # plus "enabled": bool for "motion" and "kind": "clip"|"sequence" for "custom"} -
    # replaces the earlier single fields animation_name/animation_delay/
    # animation_cues. Allows MULTIPLE expression changes/animations/VFX
    # effects per reply instead of just one. "system" (scene/particle/avatar)
    # is only set for "type": "vfx".
    script: list | None = None,
    lip_sync_cues: list | None = None,
    idle_expression: str | None = None,
    endpoint: str | None = None,
    timeout: float | None = None,
) -> dict:
    """
    Sends lip sync + expression + animation/expression timeline to the
    VRM server (port 8000).

    For each {"type": "animation", ...} in `script`, the VRM server
    (see vrm_server.py#_fetch_animation_manifest) fetches the matching manifest
    from the animation server (port 8002) and embeds it with its `at_seconds`
    in the start_animation payload. The client then switches itself - in line
    with the rough description "stopwatch runs, change expression/gesture at 6.5s" -
    when `at_seconds` is reached (client-side implementation
    is still pending, see agreement).

    Returns:
        JSON response from the server, or {} on error.
    """
    payload = {
        "audio_path": aud_path,
        "expression": expression,
        "audio_text": audio_text,
        "audio_duration": audio_duration,
        "emotion": emotion,
        "emotion_intensity": emotion_intensity,
        "script": script or [],
    }
    if idle_expression:
        payload["idle_expression"] = idle_expression

    _log = {k: v for k, v in payload.items() if v not in (None, [], 0.0)}
    if lip_sync_cues:
        payload["lip_sync_cues"] = lip_sync_cues
        _log["lip_sync_cues"] = f"{len(lip_sync_cues)} cues"  # too long to log in full
    logger.info(f"[VRM] POST /talk -> {_log}")

    try:
        url = endpoint or VRM_TALK_URL
        r = requests.post(url, json=payload, headers=auth_headers(), timeout=timeout or REQUEST_TIMEOUT)
        r.raise_for_status()
        data = r.json()
        if data.get("animations_sent"):
            logger.info(f"[VRM] {data['animations_sent']} animation(s) confirmed synchronously.")
        return data
    except requests.exceptions.ConnectionError:
        logger.warning("[VRM] VRM server not reachable (port 8000).")
        return {}
    except requests.exceptions.HTTPError as exc:
        logger.error(f"[VRM] HTTP error: {exc} – {r.text[:120]}")
        return {}
    except (requests.RequestException, ValueError) as exc:
        logger.error(f"[VRM] Unexpected error: {exc}")
        return {}


def vrm_stop(endpoint: str | None = None) -> bool:
    """Tells all VRM clients to stop speaking right now (POST /stop)."""
    url = endpoint.rstrip("/") + "/stop" if endpoint else VRM_TALK_URL.rsplit("/", 1)[0] + "/stop"
    try:
        requests.post(url, headers=auth_headers(), timeout=REQUEST_TIMEOUT).raise_for_status()
        return True
    except requests.exceptions.RequestException as exc:
        logger.warning(f"[VRM] POST /stop failed: {exc}")
        return False


def vrm_bond_up(endpoint: str, level: int, name: str) -> bool:
    """Lets the avatar celebrate a new relationship level (POST /bond_up)."""
    try:
        requests.post(
            endpoint.rstrip("/") + "/bond_up",
            json={"level": level, "name": name},
            headers=auth_headers(),
            timeout=REQUEST_TIMEOUT,
        ).raise_for_status()
        return True
    except requests.exceptions.RequestException as exc:
        logger.warning(f"[VRM] POST /bond_up failed: {exc}")
        return False


def vrm_set_state(
    state: str,
    endpoint: str | None = None,
) -> bool:
    """Switches the idle/listening/thinking/talking state on all VRM
    clients, without audio/animation (see /set_state in vrm_server.py).

    Args:
        state: "idle" | "listening" | "thinking" | "talking".
        endpoint: Optional override of the VRM server URL (otherwise from config).

    Returns:
        True on success (HTTP 200), False on error or missing clients
        (fail-soft, analogous to vrm_talk() - not a showstopper for the
        rest of the processing flow).
    """
    cfg = _load_vrm_config()
    url = (
        endpoint
        or cfg.get("set_state_endpoint")
        or (HUB.get_service_url("vrm_server", default="http://localhost:8000").rstrip("/") + "/set_state")
    )
    timeout = cfg.get("timeout", REQUEST_TIMEOUT)

    try:
        response = requests.post(url, json={"state": state}, headers=auth_headers(), timeout=timeout)
        if response.status_code == 200:
            logger.info("[vrm-ping] set_state '%s' sent.", state)
            return True
        logger.warning("[vrm-ping] set_state failed (%d): %s", response.status_code, response.text[:200])
        return False
    except requests.RequestException as exc:
        logger.warning("[vrm-ping] VRM server not reachable for set_state: %s", exc)
        return False


def check_vrm_server() -> bool:
    endpoint = VRM_TALK_URL
    if endpoint.endswith("/talk"):
        health_url = endpoint[:-5] + "/health"
    elif endpoint.endswith("/"):
        health_url = endpoint + "health"
    else:
        health_url = endpoint + "/health"
    try:
        r = requests.get(health_url, timeout=2)
        return r.status_code == 200
    except requests.RequestException as exc:
        logger.debug("[vrm-ping] Health check failed (%s): %s", health_url, exc)
        return False


# ---------------------------------------------------------------------------
# Standalone test
# ---------------------------------------------------------------------------
if __name__ == "__main__":
    import time
    from pathlib import Path

    audio = _vrm_cfg.get("default_audio_path") or str(Path("setup_files") / "main_sample.wav")
    expr = _vrm_cfg.get("default_expression", "relaxed")
    text = _vrm_cfg.get("default_audio_text", "Hello from VRM ping.")
    dur = _vrm_cfg.get("default_audio_duration", 4)
    anim = _vrm_cfg.get("default_animation_name")  # optional
    test_script = [{"type": "animation", "name": anim, "at_seconds": 0.0}] if anim else None

    vrm_talk(audio, expr, text, dur, script=test_script)
    time.sleep(dur)
