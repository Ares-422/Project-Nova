"""
Nova Start - Starts the complete Nova pipeline
(Ollama + Chatterbox TTS + VRM Server + Animation Server + Main Chat Server + Web UI)
Usage: nova /start [--no-tts] [--no-ui] [--no-ollama]
"""

__version__ = "2.0.0"
__author__ = "Nova"

import os
import subprocess
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
VENV = ROOT / ".venv" / "Scripts" / "activate.bat"
LOCAL_NODE = ROOT / "tools" / "Node.js"

OLLAMA_EXE = ROOT / "server_llm" / "ollama_dist" / "ollama app.exe"
OLLAMA_MODELS = ROOT / "server_llm" / "models"

# Same interpreter and launcher as server_tts/tts_server.bat.
CHATTERBOX_DIR = ROOT / "tools" / "chatterbox"
CHATTERBOX_PYTHON = CHATTERBOX_DIR / "python_embedded" / "python.exe"
CHATTERBOX_LAUNCHER = ROOT / "server_tts" / "chatterbox_tts_server.py"
VRM_SCRIPT = ROOT / "server" / "vrm_server.py"
ANIM_SCRIPT = ROOT / "server_animation" / "server.py"
MAIN_SCRIPT = ROOT / "server" / "main_chat.py"
WEB_UI_DIR = ROOT / "client"


def main(args):
    no_tts = "--no-tts" in args
    no_ui = "--no-ui" in args
    no_ollama = "--no-ollama" in args

    if not VENV.exists():
        print("[ERROR] Virtual environment not found.")
        return

    procs = []

    # 1. Ollama (local LLM runtime - server/process/llm_funcs/ai/client.py
    #    connects to it directly, WITHOUT a separate wrapper process in between).
    #    This step used to be missing from start_all.py entirely - "nova /start"
    #    therefore only produced a working pipeline if Ollama was already
    #    running manually/separately.
    if not no_ollama:
        if OLLAMA_EXE.exists():
            print("[Nova] Starting Ollama...")
            env = os.environ.copy()
            env["OLLAMA_MODELS"] = str(OLLAMA_MODELS)
            p = subprocess.Popen([str(OLLAMA_EXE)], env=env)
            procs.append(("Ollama", p))
            time.sleep(2)
        else:
            print(f"[WARNING] Ollama app not found at {OLLAMA_EXE}, skipped.")

    # 2. Chatterbox Turbo TTS (its own portable Python in tools/chatterbox)
    if not no_tts:
        if CHATTERBOX_PYTHON.exists():
            print("[Nova] Starting Chatterbox TTS...")
            p = subprocess.Popen([str(CHATTERBOX_PYTHON), str(CHATTERBOX_LAUNCHER)], cwd=CHATTERBOX_DIR)
            procs.append(("Chatterbox", p))
            time.sleep(2)
        else:
            print(f"[WARNING] Chatterbox not found at {CHATTERBOX_PYTHON}, TTS skipped.")
            print("          Install it with scripts\\installation\\install_chatterbox_tts.bat")

    # 3. VRM Server and 4. Animation Server - previously also missed
    #    entirely by start_all.py, although main_chat.py requires them as
    #    separate processes (chat_server only talks to them via HTTP and
    #    does not start them itself).
    print("[Nova] Starting VRM Server...")
    p = subprocess.Popen(["cmd.exe", "/c", f'call "{VENV}" && python "{VRM_SCRIPT}"'], cwd=ROOT)
    procs.append(("VRM", p))

    print("[Nova] Starting Animation Server...")
    p = subprocess.Popen(["cmd.exe", "/c", f'call "{VENV}" && python "{ANIM_SCRIPT}"'], cwd=ROOT)
    procs.append(("Animation", p))
    time.sleep(2)

    # 5. Main Chat Server
    print("[Nova] Starting Main Chat Server...")
    p = subprocess.Popen(["cmd.exe", "/c", f'call "{VENV}" && python "{MAIN_SCRIPT}"'], cwd=ROOT)
    procs.append(("MainChat", p))
    time.sleep(3)

    # 6. Web UI
    if not no_ui:
        env = os.environ.copy()
        if LOCAL_NODE.exists():
            env["PATH"] = str(LOCAL_NODE) + os.pathsep + env.get("PATH", "")
        if not (WEB_UI_DIR / "node_modules").exists():
            print("[INFO] Installing Web UI dependencies...")
            subprocess.run(["npm", "install"], cwd=WEB_UI_DIR, env=env, shell=True)
        print("[Nova] Starting Web UI...")
        p = subprocess.Popen(["npm", "run", "dev"], cwd=WEB_UI_DIR, env=env, shell=True)
        procs.append(("WebUI", p))

    print(f"\n[Nova] {len(procs)} processes started. Press Ctrl+C to stop them all.")
    print("       Started services: " + ", ".join(n for n, _ in procs))

    try:
        while True:
            time.sleep(1)
            dead = [(n, p) for n, p in procs if p.poll() is not None]
            for name, _ in dead:
                print(f"[WARNING] {name} exited unexpectedly.")
            procs = [(n, p) for n, p in procs if p.poll() is None]
            if not procs:
                print("[Nova] All processes have exited.")
                break
    except KeyboardInterrupt:
        print("\n[Nova] Stopping all processes...")
        for name, p in procs:
            p.terminate()
            print(f"  ✓ {name} stopped.")
