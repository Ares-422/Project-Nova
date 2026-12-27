"""
Nova Status - Shows the status of all Nova services (port check)
Usage: nova /status
"""

__version__ = "2.0.0"
__author__ = "Nova"

import socket
import sys
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[4]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
from config_hub.config_hub import HUB

# Now reads directly from services_config.yaml (single source of truth,
# see the file comment there) instead of a second, manually maintained
# port list - exactly the drift risk that the architecture analysis had
# originally found at this point.
SERVICE_LABELS = {
    "main_chat": "Main Chat Server",
    "vrm_server": "VRM Server",
    "animation_server": "Animation Server",
    "ollama": "Ollama",
    "chatterbox": "Chatterbox TTS",
}
# web_ui has no sensible port default here (Vite/http-server only run
# when you start them) - deliberately not part of the live status check.


def check_port(port: int, host: str = "127.0.0.1", timeout: float = 0.5) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except (ConnectionRefusedError, TimeoutError, OSError):
        return False


def _resolve_port(service: str) -> int | None:
    """Gets the port for a service from services_config.yaml, whether it is
    stored there as host+port or as a ready-made url."""
    cfg = HUB.load_yaml_config("services_config.yaml", env_var="SERVICES_CONFIG_PATH")
    entry = cfg.get(service, {}) if isinstance(cfg, dict) else {}
    if "port" in entry:
        return int(entry["port"])
    if "url" in entry:
        parsed = urlparse(entry["url"])
        return parsed.port
    return None


def main(args):
    print("\n  Project Nova — Service status")
    print("  " + "─" * 36)
    any_up = False
    for service, label in SERVICE_LABELS.items():
        port = _resolve_port(service)
        if port is None:
            print(f"  ? {label:<22} no port in services_config.yaml")
            continue
        up = check_port(port)
        icon = "●" if up else "○"
        status = "ONLINE " if up else "offline"
        print(f"  {icon} {label:<22} :{port}  {status}")
        if up:
            any_up = True
    print("  " + "─" * 36)
    print(f"  {'At least one service is running.' if any_up else 'No services detected.'}\n")
