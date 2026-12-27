"""Tests for automatic audio cleanup."""

import os
import time

from chat_server.utils import prune_audio


def _make(dirpath, name, age_s=0.0):
    f = dirpath / name
    f.write_bytes(b"RIFF")
    t = time.time() - age_s
    os.utime(f, (t, t))
    return f


def test_removes_files_over_count_limit(audio_dir):
    for i in range(5):
        _make(audio_dir, f"a{i}.wav", age_s=i)  # a0 is the newest
    assert prune_audio(max_files=3, max_age_seconds=10_000) == 2
    assert sorted(p.name for p in audio_dir.glob("*.wav")) == ["a0.wav", "a1.wav", "a2.wav"]


def test_removes_files_over_age_limit(audio_dir):
    _make(audio_dir, "new.wav", age_s=1)
    _make(audio_dir, "old.wav", age_s=5000)
    assert prune_audio(max_files=50, max_age_seconds=3600) == 1
    assert [p.name for p in audio_dir.glob("*.wav")] == ["new.wav"]


def test_ignores_non_wav_and_missing_dir(audio_dir, monkeypatch):
    (audio_dir / "keep.txt").write_text("x")
    assert prune_audio() == 0
    assert (audio_dir / "keep.txt").exists()
    import chat_server.utils as utils

    monkeypatch.setattr(utils, "AUDIO_PUBLIC_DIR", audio_dir / "does_not_exist")
    assert prune_audio() == 0
