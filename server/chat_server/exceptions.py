"""chat_server.exceptions – Module-specific exceptions for the chat server."""


class ChatServerError(Exception):
    """Base exception for the chat server module."""


class LLMTimeoutError(ChatServerError):
    """Timeout on the LLM request."""


class TTSGenerationError(ChatServerError):
    """Error during TTS audio generation."""


class ConfigurationError(ChatServerError):
    """Invalid or missing configuration."""
