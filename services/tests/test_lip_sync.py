"""Tests for the Rhubarb lip-sync cues and their way to the VRM server."""

from types import SimpleNamespace

import vrm_server

from chat_server.config import ChatServerConfig
from chat_server.lip_sync import lip_sync_cues_for
from process.tts_func import lip_sync_cues
from process.vrm_func import vrm_ping


def test_closed_lips_and_pauses_keep_the_mouth_shut():
    cues = lip_sync_cues.normalize_rhubarb_cues(
        [
            {"start": 0.0, "end": 0.2, "value": "X"},
            {"start": 0.2, "end": 0.3, "value": "A"},
            {"start": 0.3, "end": 0.3, "value": "D"},
            {"start": 0.3, "end": 0.5, "value": "C"},
        ]
    )
    assert [c["visemes"] for c in cues] == [{}, {}, {"ee": 1.0}]


def test_no_cues_when_rhubarb_is_missing_or_disabled(tmp_path, monkeypatch):
    monkeypatch.setattr(lip_sync_cues, "RHUBARB_EXE", tmp_path / "missing.exe")
    wav = tmp_path / "a.wav"
    wav.write_bytes(b"RIFF")
    assert lip_sync_cues_for(wav, "hello", ChatServerConfig({}, "Nova")) == []

    exe = tmp_path / "rhubarb.exe"
    exe.write_bytes(b"")
    monkeypatch.setattr(lip_sync_cues, "RHUBARB_EXE", exe)
    assert lip_sync_cues_for(wav, "hello", ChatServerConfig({"lip_sync_enabled": False}, "Nova")) == []


def test_vrm_talk_sends_cues_to_the_server(monkeypatch):
    sent = {}

    def fake_post(url, json, **_):
        sent.update(json)
        return SimpleNamespace(raise_for_status=lambda: None, json=lambda: {"status": "sent"})

    monkeypatch.setattr(vrm_ping.requests, "post", fake_post)
    cues = [{"start": 0.0, "end": 0.5, "visemes": {"aa": 1.0}}]
    vrm_ping.vrm_talk("audio/a.wav", "neutral", "hi", 0.5, lip_sync_cues=cues)
    assert sent["lip_sync_cues"] == cues
    assert vrm_server.TalkRequest(**sent).lip_sync_cues == cues
