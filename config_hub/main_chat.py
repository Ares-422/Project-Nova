"""Layout of main_chat.yaml: grouped into sections in the file, flat names in the code.

Files written in the older flat layout keep working.
"""

from __future__ import annotations

# (section, key in the section) -> name the code uses
_SECTION_KEYS: dict[tuple[str, str], str] = {
    ("tts", "server_url"): "tts_server_url",
    ("tts", "language"): "tts_language",
    ("tts", "streaming"): "streaming_enabled",
    ("lip_sync", "rhubarb"): "lip_sync_enabled",
    ("lip_sync", "timeout_seconds"): "lip_sync_timeout_seconds",
    ("avatar", "vrm_server_url"): "vrm_server_url",
    ("avatar", "default_expression"): "vrm_default_expression",
    ("avatar", "fallback_animation"): "vrm_fallback_animation",
    ("llm", "timeout_seconds"): "llm_timeout_seconds",
    ("logging", "level"): "log_level",
    ("companion", "interrupt"): "interrupt",
    ("companion", "mood"): "mood",
    ("companion", "relationship"): "relationship",
    ("companion", "proactive"): "proactive",
}


def flatten_main_chat(document: dict | None) -> dict:
    """Return the settings of a main_chat.yaml document under their flat names.

    Args:
        document: The parsed YAML file, with or without the ``main_chat:`` root.

    Returns:
        A new dict. A value in a section wins over a flat value of the same
        setting; a top-level ``cors_origins`` list wins over a nested one.
    """
    document = document or {}
    root = document.get("main_chat")
    if not isinstance(root, dict):
        root = document
    flat = dict(root)
    for (section, key), name in _SECTION_KEYS.items():
        block = root.get(section)
        if isinstance(block, dict) and key in block:
            flat[name] = block[key]
    if "cors_origins" in document:
        flat["cors_origins"] = document["cors_origins"]
    return flat
