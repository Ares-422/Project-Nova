"""Tests for the pose endpoints of the animation server (one JSON file per pose)."""

import json
import re

import pytest
from fastapi.testclient import TestClient
from test_other_servers import _load_anim


@pytest.fixture()
def anim(tmp_path, monkeypatch):
    mod = _load_anim()
    monkeypatch.setattr(mod, "POSES_DIR", tmp_path)
    return mod


POSE = {
    "name": "Test Pose",
    "offsets": {"head": {"x": 5.0}},
    "absolute": {"leftUpperArm": {"x": 10, "y": -20, "z": 30}},
}


def test_seed_poses_in_repo_are_valid():
    mod = _load_anim()
    files = sorted(mod.POSES_DIR.glob("*.json"))
    assert len(files) >= 17
    for f in files:
        assert mod.POSE_ID_RE.fullmatch(f.stem), f.name
        pose = mod._read_pose(f)
        assert f.stem == re.sub(r"[^a-z0-9]+", "_", pose.name.lower()).strip("_"), f.name


def test_save_list_get_delete_roundtrip(anim, tmp_path):
    c = TestClient(anim.app)
    assert c.get("/poses/list").json() == {"poses": [], "errors": []}

    r = c.put("/api/poses/test_pose", json=POSE)
    assert r.status_code == 200
    on_disk = json.loads((tmp_path / "test_pose.json").read_text(encoding="utf-8"))
    assert on_disk["name"] == "Test Pose"
    assert on_disk["absolute"]["leftUpperArm"] == {"x": 10, "y": -20, "z": 30}

    listed = c.get("/poses/list").json()
    assert [p["id"] for p in listed["poses"]] == ["test_pose"]
    assert c.get("/api/poses/test_pose").json()["pose"]["offsets"] == {"head": {"x": 5.0}}

    # overwrite
    c.put("/api/poses/test_pose", json={**POSE, "name": "Renamed"})
    assert c.get("/api/poses/test_pose").json()["pose"]["name"] == "Renamed"

    assert c.delete("/api/poses/test_pose").status_code == 200
    assert not (tmp_path / "test_pose.json").exists()
    assert c.delete("/api/poses/test_pose").status_code == 404
    assert not list(tmp_path.glob(".*.tmp"))


@pytest.mark.parametrize(
    "bad",
    [
        {"name": "x", "offsets": {"tail": {"x": 1}}},
        {"name": "x", "offsets": {"head": {"w": 1}}},
        {"name": "x", "offsets": {"head": {"x": 999}}},
        {"name": "   "},
        {"offsets": {}},
    ],
)
def test_invalid_pose_is_rejected(anim, tmp_path, bad):
    r = TestClient(anim.app).put("/api/poses/bad", json=bad)
    assert r.status_code == 422
    assert not list(tmp_path.iterdir())


@pytest.mark.parametrize("pose_id", ["..%2Fevil", "a b", "%2E%2E", ".hidden", "x" * 80])
def test_invalid_pose_ids_never_touch_the_filesystem(anim, tmp_path, pose_id):
    c = TestClient(anim.app)
    assert c.put(f"/api/poses/{pose_id}", json=POSE).status_code in (400, 404, 405)
    assert c.get(f"/api/poses/{pose_id}").status_code in (400, 404)
    assert not list(tmp_path.iterdir())


def test_broken_files_are_reported_not_fatal(anim, tmp_path):
    (tmp_path / "good.json").write_text(json.dumps(POSE), encoding="utf-8")
    (tmp_path / "broken.json").write_text("{nope", encoding="utf-8")
    (tmp_path / "bad name.json").write_text(json.dumps(POSE), encoding="utf-8")
    data = TestClient(anim.app).get("/poses/list").json()
    assert [p["id"] for p in data["poses"]] == ["good"]
    assert {e["file"] for e in data["errors"]} == {"broken.json", "bad name.json"}


def test_pose_writes_require_key_when_configured(anim, monkeypatch):
    monkeypatch.setenv("NOVA_API_KEY", "k")
    c = TestClient(anim.app)
    assert c.put("/api/poses/p", json=POSE).status_code == 401
    assert c.delete("/api/poses/p").status_code == 401
    assert c.get("/poses/list").status_code == 200
    assert c.put("/api/poses/p", json=POSE, headers={"X-API-Key": "k"}).status_code == 200


def test_animation_files_listing(anim, tmp_path, monkeypatch):
    (tmp_path / "gesture_wave.vrma").write_bytes(b"x")
    (tmp_path / "run.FBX").write_bytes(b"x")
    (tmp_path / "idle_default.json").write_text("{}", encoding="utf-8")
    (tmp_path / "notes.txt").write_text("x", encoding="utf-8")
    (tmp_path / "sub.vrma").mkdir()
    monkeypatch.setattr(anim, "CLIENT_ANIMATIONS_DIR", tmp_path)

    data = TestClient(anim.app).get("/animations/files").json()
    assert data["files"] == [
        {"file": "gesture_wave.vrma", "type": "vrma"},
        {"file": "run.FBX", "type": "mixamo"},
    ]

    monkeypatch.setattr(anim, "CLIENT_ANIMATIONS_DIR", tmp_path / "missing")
    assert TestClient(anim.app).get("/animations/files").json() == {"files": [], "directory_found": False}
