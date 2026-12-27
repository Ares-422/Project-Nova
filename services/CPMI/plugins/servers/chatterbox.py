"""
Chatterbox Server - Starts the local Chatterbox Turbo TTS server
Usage: servers/chatterbox
"""

__version__ = "1.0.0"
__author__ = "Nova"

import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
CHATTERBOX_DIR = ROOT / "tools" / "chatterbox"
CHATTERBOX_PYTHON = CHATTERBOX_DIR / "python_embedded" / "python.exe"
CHATTERBOX_LAUNCHER = ROOT / "server_tts" / "chatterbox_tts_server.py"


def main(args):
    if not CHATTERBOX_PYTHON.exists():
        print(f"[ERROR] Chatterbox not found: {CHATTERBOX_PYTHON}")
        print("        Install it with scripts\\installation\\install_chatterbox_tts.bat")
        return

    print("[Nova] Starting Chatterbox TTS server...")
    subprocess.run([str(CHATTERBOX_PYTHON), str(CHATTERBOX_LAUNCHER)], cwd=CHATTERBOX_DIR, check=False)
