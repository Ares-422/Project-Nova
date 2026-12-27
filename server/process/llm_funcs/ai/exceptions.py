"""Exceptions for the AI client (ai/client.py)."""

from __future__ import annotations


class AIClientError(Exception):
    """Base class for AI client errors."""


class AIProviderSetupError(AIClientError):
    """Provider could not be initialized."""


class AIConnectionError(AIClientError):
    """Network or API connection error."""


class AIResponseError(AIClientError):
    """Response could not be processed."""
