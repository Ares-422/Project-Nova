"""main_chat.py – Entry point for the Uvicorn server."""

import logging
import os
import sys
from pathlib import Path

# Unbuffered stdout + UTF-8 for Windows console compatibility
if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(line_buffering=True, encoding="utf-8", errors="replace")
    except (OSError, ValueError):
        pass  # Console cannot be reconfigured (e.g. redirected) - not critical
if hasattr(sys.stderr, "reconfigure"):
    try:
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except (OSError, ValueError):
        pass  # see above
os.environ.setdefault("PYTHONUNBUFFERED", "1")
os.environ.setdefault("PYTHONIOENCODING", "utf-8")

# ── Paths for imports (ONLY allowed here in the entry point!) ────────────
SERVER_DIR = Path(__file__).resolve().parent

if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))

# ── Bootstrap (MUST happen before all other imports!) ───────────────────
from process.llm_funcs.bootstrap import bootstrap, require_bootstrap

# Run bootstrap
bootstrap()

# Fail-fast check: if the bootstrap did not complete correctly, the program crashes here.
# This is intentional! (Rule: fail fast, fail loud)
try:
    require_bootstrap()
except RuntimeError as e:
    print(f"[FATAL] Bootstrap validation failed: {e}", file=sys.stderr)
    sys.exit(1)

# ── From here on all paths are set ──────────────────────────────────────
import uvicorn

from process.llm_funcs.shared.console import setup_console_logging

if __name__ == "__main__":
    # Before the app is imported, so that import-time messages are formatted too.
    setup_console_logging("chat_system.log")

from chat_server.core import app
from config_hub.config_hub import HUB
from config_hub.security import get_bind_host

if __name__ == "__main__":
    host = get_bind_host("CHAT_SERVER_HOST", HUB.get_service_host("main_chat"))
    port = int(os.getenv("CHAT_SERVER_PORT", str(HUB.get_service_port("main_chat", 9000))))

    logger = logging.getLogger(__name__)
    logger.info(f"[server] Starting on http://{host}:{port}")

    # Important: pass the app object directly
    # log_config=None: uvicorn messages go through the handlers set up above.
    uvicorn.run(app, host=host, port=port, log_level="info", log_config=None)
