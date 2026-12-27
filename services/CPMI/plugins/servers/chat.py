"""
Main Chat - Starts the Project Nova Main Chat
Usage: servers/chat
"""

__version__ = "1.0.0"
__author__ = "Nova"

import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
VENV = ROOT / ".venv" / "Scripts" / "activate.bat"
SCRIPT = ROOT / "server" / "main_chat.py"


def main(args):
    if not VENV.exists():
        print("[ERROR] Virtual environment not found.")
        return

    cmd = f'call "{VENV}" && python "{SCRIPT}"'
    print("[Nova] Starting Main Chat...")
    subprocess.run(["cmd.exe", "/c", cmd], cwd=ROOT)
