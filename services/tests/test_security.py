"""Tests for config_hub.security and the protection of the server endpoints."""

import pytest
from fastapi import Depends, FastAPI, WebSocket
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from config_hub import security


def test_no_key_means_auth_disabled():
    assert security.get_api_key() == ""
    assert security.is_valid_key(None) is True
    assert security.auth_headers() == {}


def test_valid_and_invalid_key(monkeypatch):
    monkeypatch.setenv("NOVA_API_KEY", "secret")
    assert security.is_valid_key("secret") is True
    assert security.is_valid_key("wrong") is False
    assert security.is_valid_key(None) is False
    assert security.is_valid_key("") is False


def test_auth_headers_contains_key(monkeypatch):
    monkeypatch.setenv("NOVA_API_KEY", "abc")
    assert security.auth_headers({"X-Foo": "1"}) == {"X-Foo": "1", "X-API-Key": "abc"}


def test_bind_host_defaults_to_loopback(monkeypatch):
    monkeypatch.delenv("X_HOST", raising=False)
    assert security.get_bind_host("X_HOST") == "127.0.0.1"
    assert security.get_bind_host("X_HOST", "10.0.0.5") == "10.0.0.5"


def test_bind_host_env_overrides_config(monkeypatch):
    monkeypatch.setenv("X_HOST", "192.168.1.2")
    assert security.get_bind_host("X_HOST", "127.0.0.1") == "192.168.1.2"


def test_bind_all_interfaces_without_key_warns(monkeypatch, caplog):
    monkeypatch.setenv("X_HOST", "0.0.0.0")
    with caplog.at_level("WARNING"):
        assert security.get_bind_host("X_HOST") == "0.0.0.0"
    assert "NOVA_API_KEY" in caplog.text


def _app() -> FastAPI:
    app = FastAPI()

    @app.get("/protected", dependencies=[Depends(security.require_api_key)])
    def protected():
        return {"ok": True}

    @app.websocket("/ws")
    async def ws_endpoint(ws: WebSocket):
        if not await security.websocket_authorized(ws):
            return
        await ws.accept()
        await ws.send_text("hi")
        await ws.close()

    return app


def test_http_open_without_configured_key():
    assert TestClient(_app()).get("/protected").status_code == 200


def test_http_requires_key_when_configured(monkeypatch):
    monkeypatch.setenv("NOVA_API_KEY", "k")
    client = TestClient(_app())
    assert client.get("/protected").status_code == 401
    assert client.get("/protected", headers={"X-API-Key": "nope"}).status_code == 401
    assert client.get("/protected", headers={"X-API-Key": "k"}).status_code == 200


def test_websocket_key_via_query_param(monkeypatch):
    monkeypatch.setenv("NOVA_API_KEY", "k")
    client = TestClient(_app())
    with pytest.raises(WebSocketDisconnect):  # server closes with 1008 before accept()
        with client.websocket_connect("/ws"):
            pass
    with client.websocket_connect("/ws?api_key=k") as ws:
        assert ws.receive_text() == "hi"
