"""
CMD Plugin - Execute Windows commands
"""

__version__ = "1.0.0"
__author__ = "System"

import subprocess


def main(args):
    """Execute CMD command"""
    if not args:
        print("Usage: default /cmd <command>")
        print("  default /cmd dir")
        print("  default /cmd echo hello")
        print("  default /cmd shutdown -s -t 10")
        return

    command = " ".join(args)
    print(f"\n[CMD] {command}")

    try:
        process = subprocess.run(["cmd.exe", "/c", command], capture_output=True, text=True, encoding="cp850")

        if process.stdout:
            print(process.stdout.rstrip())
        if process.stderr:
            print(f"Error: {process.stderr.rstrip()}")

    except (OSError, UnicodeError, subprocess.SubprocessError) as e:
        print(f"Error: {e}")
