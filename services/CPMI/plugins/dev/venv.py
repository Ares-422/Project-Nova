"""
Venv - Manages the Python virtual environment of Project Nova
Usage: dev /venv info
       dev /venv install <package>
       dev /venv update
       dev /venv freeze
"""

__version__ = "1.0.0"
__author__ = "Nova"

import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
VENV = ROOT / ".venv"
PYTHON = VENV / "Scripts" / "python.exe"
PIP = VENV / "Scripts" / "pip.exe"
REQ = ROOT / "requirements.txt"


def run(cmd):
    subprocess.run(cmd, cwd=ROOT)


def main(args):
    if not VENV.exists():
        print(f"[ERROR] Venv not found: {VENV}")
        return

    sub = args[0] if args else "info"

    if sub == "info":
        print("\n  Projekt Nova — venv Info")
        print("  " + "─" * 40)
        print(f"  Python : {PYTHON}")
        print(f"  Exists : {PYTHON.exists()}")
        if REQ.exists():
            pkgs = [
                entry.strip()
                for entry in REQ.read_text().splitlines()
                if entry.strip() and not entry.startswith("#")
            ]
            print(f"  requirements.txt: {len(pkgs)} packages")
        print()
        run([str(PYTHON), "--version"])

    elif sub == "install":
        if len(args) < 2:
            print("Usage: dev /venv install <package>")
            return
        pkg = args[1]
        print(f"[Nova] Installing {pkg}...")
        run([str(PIP), "install", pkg])

    elif sub == "update":
        print("[Nova] Updating all packages from requirements.txt...")
        if not REQ.exists():
            print(f"[ERROR] requirements.txt not found: {REQ}")
            return
        run([str(PIP), "install", "-r", str(REQ), "--upgrade"])

    elif sub == "freeze":
        print("[Nova] Installed packages:\n")
        run([str(PIP), "freeze"])

    else:
        print(f"[ERROR] Unknown command: {sub}")
        print("  Available: info, install, update, freeze")
