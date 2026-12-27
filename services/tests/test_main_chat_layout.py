from pathlib import Path

import yaml

from chat_server.config import ChatServerConfig
from config_hub.main_chat import flatten_main_chat

ROOT = Path(__file__).resolve().parents[2]


def _config(text: str) -> ChatServerConfig:
    return ChatServerConfig(flatten_main_chat(yaml.safe_load(text)), "Nova")


def test_rhubarb_can_be_switched_off_and_on():
    assert _config("main_chat:\n  lip_sync:\n    rhubarb: false\n").lip_sync_enabled is False
    assert _config("main_chat:\n  lip_sync:\n    rhubarb: true\n").lip_sync_enabled is True


def test_older_flat_file_still_works():
    config = _config('main_chat:\n  lip_sync_enabled: false\n  tts_language: "de"\n')
    assert config.lip_sync_enabled is False
    assert config.tts_language == "de"


def test_shipped_file_is_read_completely():
    document = yaml.safe_load((ROOT / "character_files/pipeline/main_chat.yaml").read_text(encoding="utf-8"))
    flat = flatten_main_chat(document)
    assert flat["lip_sync_enabled"] is True
    assert flat["mood"]["enabled"] is True
    assert flat["proactive"]["max_per_day"] == 6
    assert "http://localhost:8000" in flat["cors_origins"]
