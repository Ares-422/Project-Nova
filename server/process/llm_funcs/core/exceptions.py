"""Exceptions for the chat pipeline (core/system.py, core/chat_loop.py)."""

from __future__ import annotations


class ChatError(Exception):
    """Error during the chat pipeline."""


class ToolError(Exception):
    """Error during tool execution.

    Currently unused: the former server_toolbox tool server was removed
    and this exception serves as a general placeholder for pipeline errors.
    """
