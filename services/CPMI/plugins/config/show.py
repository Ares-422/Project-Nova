"""
Config Show - Shows the contents of a Nova YAML configuration file
Usage: config /show <config_name>
       config /show main_chat
       config /show tts_config
       config /show          (lists all available configs)
"""

__version__ = "1.0.0"
__author__ = "Nova"

from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
CONFIG_DIR = ROOT / "character_files"

KNOWN = ["main_chat", "llm_system_config", "tts_config", "asr_config", "vision_config", "vrm_ping_config"]


def main(args):
    if not CONFIG_DIR.exists():
        print(f"[ERROR] character_files folder not found: {CONFIG_DIR}")
        return

    if not args:
        files = list(CONFIG_DIR.rglob("*.yaml")) + list(CONFIG_DIR.rglob("*.yml"))
        print("\n  YAML configurations in character_files/ (incl. subfolders)")
        print("  " + "─" * 40)
        for f in sorted(files):
            print(f"    {f.relative_to(CONFIG_DIR)}")
        print("\n  Usage: config /show <name_without_extension>\n")
        return

    name = args[0]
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
        print(f"  Searched in: {CONFIG_DIR} (incl. subfolders)")
        return

    print(f"\n  {path.relative_to(CONFIG_DIR)}")
    print("  " + "─" * 40)
    print(path.read_text(encoding="utf-8"))
