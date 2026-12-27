"""
PowerShell Plugin - Execute PowerShell commands
"""

__version__ = "1.0.0"
__author__ = "System"

import subprocess


def main(args):
    """Execute PowerShell command"""
    if not args:
        print("Usage: default /powershell <command>")
        print("  default /powershell Get-Process")
        print("  default /powershell Write-Host 'hello'")
        return

    command = " ".join(args)
    print(f"\n[PS] {command}")

    try:
        process = subprocess.run(
            ["powershell.exe", "-ExecutionPolicy", "Bypass", "-NoProfile", "-Command", command],
            capture_output=True,
            text=True,
            encoding="utf-16-le",
        )

        if process.stdout:
            print(process.stdout.rstrip())
        if process.stderr:
            print(f"Warning: {process.stderr.rstrip()}")

    except (OSError, UnicodeError, subprocess.SubprocessError) as e:
        print(f"Error: {e}")
