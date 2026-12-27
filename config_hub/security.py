"""config_hub.security - shared security helpers for all Nova servers.

Goals:
- Servers bind to loopback (``127.0.0.1``) by default.
- Optional API key (``NOVA_API_KEY``): if set, the controlling endpoints
  (``/message``, ``/talk``, ``/set_state``, ``/audio/cleanup`` and the
  WebSockets) require the header ``X-API-Key`` or, for WebSockets, the
  query parameter ``?api_key=``. If it is NOT set, the behavior stays as
  before (sensible as long as only loopback is used).
- A unified CORS allowlist instead of ``"*"``.

The key is read from the environment on every access so that it also
applies after a ``.env`` has been loaded.
"""

from __future__ import annotations

import hmac
import logging
import os
from pathlib import Path
from typing import Any

try:  # FastAPI is optional (clients without a server also import this module)
    from fastapi import HTTPException, Request
except ImportError:  # pragma: no cover
    HTTPException = None  # type: ignore[assignment,misc]
    Request = Any  # type: ignore[assignment,misc]

logger = logging.getLogger(__name__)

__all__ = [
    "API_KEY_ENV",
    "API_KEY_HEADER",
    "API_KEY_QUERY_PARAM",
    "DEFAULT_BIND_HOST",
    "DEFAULT_CORS_ORIGINS",
    "auth_headers",
    "get_api_key",
    "get_bind_host",
    "is_valid_key",
    "require_api_key",
    "websocket_authorized",
]

API_KEY_ENV = "NOVA_API_KEY"
API_KEY_HEADER = "X-API-Key"
API_KEY_QUERY_PARAM = "api_key"

#: Default bind address. Intentionally overridden via env/config for LAN access.
DEFAULT_BIND_HOST = "127.0.0.1"

#: Local development origins (Vite, simple static server, Electron overlay).
DEFAULT_CORS_ORIGINS: list[str] = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:8080",
    "http://127.0.0.1:8080",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
]

_PROJECT_ROOT = Path(__file__).resolve().parent.parent
_dotenv_loaded = False


def _ensure_dotenv() -> None:
    """Loads ``.env`` once from the project root/llm_funcs (without override)."""
    global _dotenv_loaded
    if _dotenv_loaded:
        return
    _dotenv_loaded = True
    try:
        from dotenv import load_dotenv
    except ImportError:
        return
    for p in (
        _PROJECT_ROOT / ".env",
        _PROJECT_ROOT / "server" / "process" / "llm_funcs" / ".env",
    ):
        if p.is_file():
            load_dotenv(p, override=False)


def get_api_key() -> str:
    """Returns the configured API key (empty string = auth disabled)."""
    _ensure_dotenv()
    return os.environ.get(API_KEY_ENV, "").strip()


def is_valid_key(candidate: str | None) -> bool:
    """Checks a key in constant time. Always ``True`` when no key is configured."""
    expected = get_api_key()
    if not expected:
        return True
    if not candidate:
        return False
    return hmac.compare_digest(candidate.encode("utf-8"), expected.encode("utf-8"))


def auth_headers(extra: dict[str, str] | None = None) -> dict[str, str]:
    """Headers for outgoing Python requests to other Nova servers."""
    headers: dict[str, str] = dict(extra or {})
    key = get_api_key()
    if key:
        headers[API_KEY_HEADER] = key
    return headers


def get_bind_host(env_var: str, configured: str | None = None) -> str:
    """Determines the bind address: env var > config > loopback.

    A value of ``0.0.0.0`` (all interfaces) is accepted but logged with a
    warning - especially clearly when no API key is set.
    """
    host = (os.environ.get(env_var) or configured or DEFAULT_BIND_HOST).strip()
    if host in ("0.0.0.0", "::"):
        if get_api_key():
            logger.warning("[security] %s binds to %s (all interfaces); API key is active.", env_var, host)
        else:
            logger.warning(
                "[security] %s binds to %s (all interfaces) WITHOUT %s - anyone on the network "
                "can control the server. Set %s or bind to 127.0.0.1.",
                env_var,
                host,
                API_KEY_ENV,
                API_KEY_ENV,
            )
    return host


def require_api_key(request: Request) -> None:
    """FastAPI dependency for HTTP endpoints: ``Depends(require_api_key)``.

    Raises:
        fastapi.HTTPException: 401 if a key is configured and it is missing/wrong.
    """
    if not get_api_key():
        return
    if not is_valid_key(request.headers.get(API_KEY_HEADER)):
        raise HTTPException(status_code=401, detail="Invalid or missing API key")


async def websocket_authorized(ws: Any) -> bool:
    """Checks the key of a WebSocket (header or ``?api_key=``).

    On failure the connection is closed with code 1008 and ``False`` is
    returned; the caller must then return immediately.
    """
    if not get_api_key():
        return True
    candidate = ws.headers.get(API_KEY_HEADER) or ws.query_params.get(API_KEY_QUERY_PARAM)
    if is_valid_key(candidate):
        return True
    logger.warning(
        "[security] WebSocket from %s rejected without a valid API key.", getattr(ws, "client", "?")
    )
    await ws.close(code=1008)
    return False
