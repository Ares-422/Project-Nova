"""
Config Edit - Opens a Nova YAML configuration file in an editor
Usage: config /edit <config_name>
       config /edit tts_config
       config /edit main_chat --editor notepad
"""

__version__ = "1.0.0"
__author__ = "Nova"

import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
CONFIG_DIR = ROOT / "character_files"


def find_editor():
    for ed in ["code", "notepad++", "notepad"]:
        if shutil.which(ed):
            return ed
    return "notepad"


def main(args):
    if not args:
        print("Usage: config /edit <config_name> [--editor <editor>]")
        return

    editor = find_editor()
    name = None
    i = 0
    while i < len(args):
        if args[i] == "--editor" and i + 1 < len(args):
            editor = args[i + 1]
            i += 2
        else:
            name = args[i]
            i += 1

    if not name:
        print("[ERROR] No file name given.")
        return

    candidates = [
        CONFIG_DIR / f"{name}.yaml",
        CONFIG_DIR / f"{name}.yml",
        CONFIG_DIR / name,
    ]
    path = next((p for p in candidates if p.exists()), None)

    if not path:
        # Fall back to a recursive search in case the file is in one of the
        # subfolders (character/, pipeline/, modules/, ...).
        matches = sorted(CONFIG_DIR.rglob(f"{name}.yaml")) + sorted(CONFIG_DIR.rglob(f"{name}.yml"))
        path = matches[0] if matches else None

    if not path:
        print(f"[ERROR] Configuration not found: {name}")
        return

    print(f"[Nova] Opening {path.name} with {editor}...")
    subprocess.Popen([editor, str(path)])
