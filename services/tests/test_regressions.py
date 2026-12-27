"""Regression tests: prompt ANIMATION instructions, /talk duration alias, backup contents."""

import runpy
from pathlib import Path

import vrm_server

from process.llm_funcs.core.prompt_builder import _build_output_format

ROOT = Path(__file__).resolve().parents[2]


def test_prompt_explains_the_animation_tag_outside_beat_mode():
    assert "[ANIMATION:description]" in _build_output_format(["waving"])
    assert "[ANIMATION:description]" not in _build_output_format(["waving"], beat_mode=True)


def test_talk_accepts_deprecated_duration_alias():
    request = vrm_server.TalkRequest(audio_path="a.wav", audio_text="hi", audio_duraction=2.0)
    assert request.audio_duration == 2.0


def test_backup_keeps_user_content():
    excluded = set(runpy.run_path(str(ROOT / "backup.py"))["EXCLUDED_DIRS"])
    assert not excluded & {"animations", "poses", "clips", "sequences", "manifests", "vfx"}


def test_backup_leaves_out_the_env_file_with_the_token():
    assert ".env" in runpy.run_path(str(ROOT / "backup.py"))["EXCLUDED_DIRS"]


def test_console_formatter_and_filter():
    import logging

    from process.llm_funcs.shared.console import FILE_ONLY, ConsoleFilter, ConsoleFormatter

    def record(msg, level=logging.INFO, name="chat_server.core", **extra):
        rec = logging.LogRecord(name, level, __file__, 1, msg, None, None)
        rec.__dict__.update(extra)
        return rec

    line = ConsoleFormatter().format(record("[startup] ready\nsecond line"))
    first, second = line.split("\n")
    assert "startup" in first and first.endswith("ready") and "[startup]" not in first
    assert second.strip() == "second line" and "\x1b" not in line

    refused = "[tts] HTTPConnectionPool(host='127.0.0.1', port=8004): Max retries exceeded"
    assert ConsoleFormatter().format(record(refused)).endswith("no connection to 127.0.0.1:8004")

    keep = ConsoleFilter().filter
    assert not keep(record("dump", **FILE_ONLY))
    assert not keep(record('GET /status HTTP/1.1" 200', name="uvicorn.access"))
    assert keep(record('POST /message HTTP/1.1" 429', name="uvicorn.access"))
