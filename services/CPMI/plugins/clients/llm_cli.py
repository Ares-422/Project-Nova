"""
LLM CLI - Starts the LLM CLI interface
"""

__version__ = "1.1.0"
__author__ = "Nova"

import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
VENV = ROOT / ".venv" / "Scripts" / "activate.bat"
SERVER_DIR = ROOT / "server"


def main(args):
    if not VENV.exists():
        print("[ERROR] Virtual environment not found.")
        return

    # Module invocation instead of a direct script path (python "...\llm_scr.py"):
    # cli/llm_scr.py now uses clean package imports (process.llm_funcs...)
    # instead of the earlier flat sys.path hacks - for that, Python has to
    # see the file as part of the package (-m), not as a standalone script.
    cmd = f'call "{VENV}" && python -m process.llm_funcs.cli.llm_scr'
    print("[Nova] Starting LLM CLI interface...")
    subprocess.run(["cmd.exe", "/c", cmd], cwd=SERVER_DIR)
