"""
Ollama - Starts Ollama (local LLM runtime, used by llm_funcs/ai/client.py)
Usage: servers/ollama

This plugin used to also start its own FastAPI wrapper
(server_llm/server.py, port 8003). It was removed: unused legacy code,
since llm_funcs/ai/client.py connects to Ollama directly and never went
through that wrapper. This plugin now only starts Ollama itself,
which is what the actual chat path needs.
"""

__version__ = "2.0.0"
__author__ = "Nova"

import os
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
OLLAMA_EXE = ROOT / "server_llm" / "ollama_dist" / "ollama app.exe"
OLLAMA_MODELS = ROOT / "server_llm" / "models"


def main(args):
    if not OLLAMA_EXE.exists():
        print(f"[ERROR] Ollama app not found: {OLLAMA_EXE}")
        return

    env = os.environ.copy()
    env["OLLAMA_MODELS"] = str(OLLAMA_MODELS)

    print("[Nova] Starting Ollama app...")
    subprocess.Popen([str(OLLAMA_EXE)], env=env)
