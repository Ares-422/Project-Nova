"""
RAG - Shows info about the RAG database and the FAISS cache
Usage: dev /rag info
       dev /rag clear-cache   (deletes only the FAISS cache, not the DB)
       dev /rag list          (lists files in RAG_Database/)
"""

__version__ = "1.0.0"
__author__ = "Nova"

import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
RAG_DIR = ROOT / "RAG_Database"
FAISS_DIR = ROOT / "faiss_cache"


def dir_size(p: Path) -> str:
    if not p.exists():
        return "not found"
    total = sum(f.stat().st_size for f in p.rglob("*") if f.is_file())
    for unit in ["B", "KB", "MB", "GB"]:
        if total < 1024:
            return f"{total:.1f} {unit}"
        total /= 1024
    return f"{total:.1f} TB"


def main(args):
    sub = args[0] if args else "info"

    if sub == "info":
        print("\n  Projekt Nova — RAG & FAISS")
        print("  " + "─" * 40)
        print(f"  RAG_Database/  : {dir_size(RAG_DIR)}")
        if RAG_DIR.exists():
            files = list(RAG_DIR.rglob("*"))
            print(f"                   {len(files)} files")
        print(f"  faiss_cache/   : {dir_size(FAISS_DIR)}")
        if FAISS_DIR.exists():
            files = list(FAISS_DIR.rglob("*"))
            print(f"                   {len(files)} files")
        print()

    elif sub == "list":
        if not RAG_DIR.exists():
            print(f"[ERROR] RAG_Database not found: {RAG_DIR}")
            return
        print("\n  Files in RAG_Database/")
        print("  " + "─" * 40)
        for f in sorted(RAG_DIR.rglob("*")):
            if f.is_file():
                size = f.stat().st_size
                print(f"  {f.relative_to(RAG_DIR)}  ({size} B)")
        print()

    elif sub == "clear-cache":
        if not FAISS_DIR.exists():
            print(f"[INFO] No FAISS cache present: {FAISS_DIR}")
            return
        confirm = input(f"  Delete FAISS cache? ({FAISS_DIR}) [y/N]: ").strip().lower()
        if confirm in ("y", "j"):  # "j" kept for backward compatibility (German "ja")
            shutil.rmtree(FAISS_DIR)
            print("  ✓ FAISS cache deleted.")
        else:
            print("  Cancelled.")

    else:
        print(f"[ERROR] Unknown command: {sub}")
        print("  Available: info, list, clear-cache")
