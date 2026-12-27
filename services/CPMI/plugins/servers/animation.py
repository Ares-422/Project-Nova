"""
Animation Server - Starts the Project Nova Animation Server
Usage: servers/animation
"""

__version__ = "1.0.0"
__author__ = "Nova"

import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
VENV = ROOT / ".venv" / "Scripts" / "activate.bat"
SCRIPT = ROOT / "server_animation" / "server.py"


def main(args):
    if not VENV.exists():
        print("[ERROR] Virtual environment not found.")
        return

    print("[Nova] Starting Animation Server...")
    # Use the python executable from venv directly
    python_exe = VENV.parent / "python.exe"  # or just "python" on Linux/Mac
    if not python_exe.exists():
        python_exe = VENV.parent / "python"

    subprocess.run([str(python_exe), str(SCRIPT)], cwd=ROOT)
