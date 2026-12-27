"""
IndexTTS Server - Starts the IndexTTS-2.5 API server (GPU, own .venv)
Usage: servers/indextts  (see CPMI plugin naming: <category>/<filename>)

Replaces the earlier GPT-SoVITS server (no CUDA on Blackwell GPUs,
RTX 50xx / sm_120). tts_api_server.py lives in its OWN project
outside Project Nova (its own .venv with a matching Torch/CUDA stack),
hence the path via INDEXTTS_PROJECT_DIR instead of a relative path
inside this repo.
"""
__version__ = "2.0.0"
__author__ = "Nova"

import os
import subprocess
from pathlib import Path

INDEXTTS_PROJECT_DIR = Path(
    os.environ.get("INDEXTTS_PROJECT_DIR", r"C:\Users\Colin\Desktop\Project_Nova\tools\index-tts")
)
TTS_API_SCRIPT = INDEXTTS_PROJECT_DIR / "tts_api_server.py"


def main(args):
    if not INDEXTTS_PROJECT_DIR.exists():
        print(f"[ERROR] index-tts project not found: {INDEXTTS_PROJECT_DIR}")
        print("        Adjust the path via the INDEXTTS_PROJECT_DIR environment variable")
        print("        if it is located elsewhere on your machine.")
        return

    if not TTS_API_SCRIPT.exists():
        print(f"[ERROR] tts_api_server.py not found: {TTS_API_SCRIPT}")
        return

    print("[Nova] Starting IndexTTS-2.5 API server (own .venv via uv)...")
    subprocess.run(
        ["uv", "run", "tts_api_server.py"],
        cwd=INDEXTTS_PROJECT_DIR,
    )
