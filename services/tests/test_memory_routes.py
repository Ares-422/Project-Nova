"""HTTP API of the memory inspector."""

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from chat_server.memory_routes import build_memory_router
from llm_funcs.memory.session import MemorySession


@pytest.fixture
def api(tmp_path, monkeypatch):
    monkeypatch.delenv("NOVA_API_KEY", raising=False)
    session = MemorySession(tmp_path / "m.db")
    app = FastAPI()
    app.include_router(build_memory_router(lambda: session))
    return TestClient(app), session


def test_inspect_lists_everything(api):
    client, session = api
    session.store.add_note("fact", "User plays guitar in a band")
    data = client.get("/memory").json()
    assert set(data) == {"stats", "core_card", "notes", "notepad", "episodes", "last_retrieval"}
    assert data["notes"][0]["text"] == "User plays guitar in a band"
    assert data["stats"]["active_notes"] == 1


def test_add_edit_delete_roundtrip(api):
    client, session = api
    r = client.post(
        "/memory/notes", json={"kind": "moment", "text": "User has an exam", "when": "2099-01-05"}
    )
    assert r.status_code == 201
    note_id = r.json()["id"]
    note = session.store.get_note(note_id)
    assert note["due_at"] == "2099-01-05" and note["importance"] == 3

    assert (
        client.patch(f"/memory/notes/{note_id}", json={"text": "User has a driving exam"}).status_code == 200
    )
    assert session.store.get_note(note_id)["text"] == "User has a driving exam"

    assert client.delete(f"/memory/notes/{note_id}").status_code == 200
    assert client.delete(f"/memory/notes/{note_id}").status_code == 404
    assert (
        client.patch(f"/memory/notes/{note_id}", json={"text": "User has a driving exam"}).status_code == 404
    )


def test_invalid_input_is_rejected(api):
    client, _ = api
    assert client.post("/memory/notes", json={"kind": "fact", "text": "I like pizza"}).status_code == 422
    assert (
        client.post("/memory/notes", json={"kind": "weird", "text": "User likes pizza a lot"}).status_code
        == 422
    )
    assert client.post("/memory/notes", json={"kind": "fact", "text": ""}).status_code == 422
    client.post("/memory/notes", json={"kind": "fact", "text": "User likes pizza a lot"})
    assert (
        client.post("/memory/notes", json={"kind": "fact", "text": "User likes pizza a lot"}).status_code
        == 422
    )
    assert client.patch("/memory/notes/1", json={"text": "my pizza"}).status_code == 422


def test_notepad_and_episode_delete(api):
    client, session = api
    session.notepad.apply(
        [{"op": "add", "kind": "fact", "text": "User plays guitar in a band"}], ["I play guitar in a band"]
    )
    session.store.add_episode("We talked about music.", "2026-11-20T10:00:00")
    assert client.delete("/memory/notepad/0").status_code == 200
    assert client.delete("/memory/notepad/0").status_code == 404
    ep_id = session.store.last_episode()["id"]
    assert client.delete(f"/memory/episodes/{ep_id}").status_code == 200
    assert client.delete(f"/memory/episodes/{ep_id}").status_code == 404


def test_requires_api_key_when_configured(tmp_path, monkeypatch):
    monkeypatch.setenv("NOVA_API_KEY", "secret")
    session = MemorySession(tmp_path / "m.db")
    app = FastAPI()
    app.include_router(build_memory_router(lambda: session))
    client = TestClient(app)
    assert client.get("/memory").status_code == 401
    assert client.get("/memory", headers={"X-API-Key": "wrong"}).status_code == 401
    assert client.get("/memory", headers={"X-API-Key": "secret"}).status_code == 200


def test_503_while_system_not_ready(monkeypatch):
    monkeypatch.delenv("NOVA_API_KEY", raising=False)
    app = FastAPI()
    app.include_router(build_memory_router(lambda: None))
    assert TestClient(app).get("/memory").status_code == 503
