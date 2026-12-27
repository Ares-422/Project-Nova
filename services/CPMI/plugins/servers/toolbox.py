"""
Toolbox Server - REMOVED.

The former server_toolbox/ tool server was removed from the project
(see README). This plugin remains only as a clear error message,
instead of silently failing with a "file not found" error -
and can be removed once nobody calls `servers/toolbox` out of
habit any more.
"""

__version__ = "2.0.0"
__author__ = "Nova"


def main(args):
    print("[Nova] The toolbox server was removed from the project (see README).")
    print("       This command intentionally does nothing any more.")
