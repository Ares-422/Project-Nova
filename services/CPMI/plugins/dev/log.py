"""
Logs - Shows the last log lines of a Nova service
Usage: dev /logs <service> [--lines 50]
       dev /logs server
       dev /logs llm --lines 100
       dev /logs          (lists available log files)
"""

__version__ = "1.0.0"
__author__ = "Nova"

from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]

# Known log paths - adjust if they differ
LOG_PATHS = {
    "server": ROOT / "server" / "logs",
    "animation": ROOT / "server_animation" / "logs",
}
# Earlier entries "llm" (server_llm/logs) and "toolbox" (server_toolbox/logs)
# removed: both folders no longer exist in the project (server_llm's
# FastAPI wrapper was unused legacy code, server_toolbox was already
# removed earlier according to the README).


def tail(path: Path, n: int) -> list[str]:
    lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
    return lines[-n:]


def main(args):
    if not args:
        print("\n  Available services:")
        for name, p in LOG_PATHS.items():
            logs = list(p.glob("*.log")) if p.exists() else []
            status = f"{len(logs)} Log(s)" if logs else "no logs found"
            print(f"    {name:<12} → {p.relative_to(ROOT)}  [{status}]")
        print("\n  Usage: dev /logs <service> [--lines N]\n")
        return

    dienst = args[0]
    n_lines = 50
    if "--lines" in args:
        idx = args.index("--lines")
        try:
            n_lines = int(args[idx + 1])
        except (IndexError, ValueError):
            pass

    if dienst not in LOG_PATHS:
        print(f"[ERROR] Unknown service: {dienst}")
        print(f"  Known: {', '.join(LOG_PATHS)}")
        return

    log_dir = LOG_PATHS[dienst]
    if not log_dir.exists():
        print(f"[INFO] Log directory not found: {log_dir}")
        return

    logs = sorted(log_dir.glob("*.log"), key=lambda p: p.stat().st_mtime, reverse=True)
    if not logs:
        print(f"[INFO] No .log files in {log_dir}")
        return

    latest = logs[0]
    print(f"\n  {latest.name}  (last {n_lines} lines)")
    print("  " + "─" * 60)
    for line in tail(latest, n_lines):
        print(f"  {line}")
    print()
