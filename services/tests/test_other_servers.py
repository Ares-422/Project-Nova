"""Smoke tests for the VRM and animation servers (auth, CORS, health)."""

import importlib

import pytest
from fastapi.testclient import TestClient


@pytest.fixture(scope="module")
def vrm():
    return importlib.import_module("vrm_server")


@pytest.fixture(scope="module")
def anim():
    return _load_anim()


def _load_anim():
    import importlib.util
    from pathlib import Path

    path = Path(__file__).resolve().parents[2] / "server_animation" / "server.py"
    spec = importlib.util.spec_from_file_location("nova_animation_server", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_vrm_control_endpoints_require_key(vrm, monkeypatch):
    monkeypatch.setenv("NOVA_API_KEY", "k")
    c = TestClient(vrm.app)
    assert c.post("/set_state", json={"state": "idle"}).status_code == 401
    assert c.post("/talk", json={}).status_code == 401
    # With a key the normal validation/logic applies (no more 401)
    r = c.post("/set_state", json={"state": "idle"}, headers={"X-API-Key": "k"})
    assert r.status_code != 401


def test_vrm_health_stays_open(vrm, monkeypatch):
    monkeypatch.setenv("NOVA_API_KEY", "k")
    assert TestClient(vrm.app).get("/health").status_code == 200


def test_animation_server_health_and_cors(anim):
    c = TestClient(anim.app)
    assert c.get("/health").status_code == 200
    r = c.get("/health", headers={"Origin": "http://evil.example"})
    assert "access-control-allow-origin" not in r.headers
    r = c.get("/health", headers={"Origin": "http://localhost:8080"})
    assert r.headers.get("access-control-allow-origin") == "http://localhost:8080"
