"""Tests for /message (auth, validation, queue limit) without LLM/TTS.

``TestClient`` is deliberately NOT used as a context manager so that the
lifespan (LLM/TTS initialization) does not start.
"""

import asyncio

import pytest
from fastapi.testclient import TestClient

from chat_server import core


@pytest.fixture
def client(monkeypatch):
    # Fresh, small queue per test
    monkeypatch.setattr(core.runner, "input_queue", asyncio.Queue(maxsize=2))
    return TestClient(core.app)


def test_message_is_queued(client):
    r = client.post("/message", json={"text": " hello ", "source": "test"})
    assert r.status_code == 200
    job = core.runner.input_queue.get_nowait()
    assert job["text"] == "hello"
    assert job["source"] == "test"
    assert job["msg_id"] == r.json()["message_id"]


def test_empty_message_rejected(client):
    assert client.post("/message", json={"text": "   "}).status_code == 400


def test_queue_full_returns_429(client):
    assert client.post("/message", json={"text": "a"}).status_code == 200
    assert client.post("/message", json={"text": "b"}).status_code == 200
    r = client.post("/message", json={"text": "c"})
    assert r.status_code == 429
    assert r.headers.get("retry-after") == "5"
    assert core.runner.input_queue.qsize() == 2


def test_enqueue_returns_false_when_full(monkeypatch):
    monkeypatch.setattr(core.runner, "input_queue", asyncio.Queue(maxsize=1))
    assert core.runner.enqueue(text="a", source="t", msg_id="1") is True
    assert core.runner.enqueue(text="b", source="t", msg_id="2") is False


def test_message_requires_key_when_configured(client, monkeypatch):
    monkeypatch.setenv("NOVA_API_KEY", "k")
    assert client.post("/message", json={"text": "x"}).status_code == 401
    ok = client.post("/message", json={"text": "x"}, headers={"X-API-Key": "k"})
    assert ok.status_code == 200


def test_cleanup_endpoint_requires_key(client, monkeypatch):
    monkeypatch.setenv("NOVA_API_KEY", "k")
    assert client.delete("/audio/cleanup").status_code == 401


def test_cors_has_no_wildcard():
    cors = [m for m in core.app.user_middleware if m.cls.__name__ == "CORSMiddleware"][0]
    assert "*" not in cors.kwargs["allow_origins"]
