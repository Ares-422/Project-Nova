"""
Web UI - Starts the Project Nova Web UI via http-server
"""

__version__ = "1.0.0"
__author__ = "Nova"

import os
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
APP_DIR = ROOT / "client"
LOCAL_NODE = ROOT / "tools" / "Node.js"


def main(args):
    if not APP_DIR.exists():
        print(f"[ERROR] Client directory not found: {APP_DIR}")
        return

    env = os.environ.copy()
    if LOCAL_NODE.exists():
        print("[Nova] Using local Node.js...")
        env["PATH"] = str(LOCAL_NODE) + os.pathsep + env.get("PATH", "")
    else:
        print("[INFO] Local Node.js not found, using system Node.js.")

    if not (APP_DIR / "node_modules").exists():
        print("[INFO] Installing dependencies...")
        subprocess.run(["npm", "install"], cwd=APP_DIR, env=env, shell=True)

    print("[Nova] Starting Web UI with http-server...")
    subprocess.run(["npm", "run", "dev"], cwd=APP_DIR, env=env, shell=True)
