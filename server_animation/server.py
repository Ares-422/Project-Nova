"""
Animation server module.
Hosts only animation manifests (JSON) and provides the LLM with a list of
available animations.

Additionally it manages the debug-menu poses (one JSON file per pose in
``poses/``, readable and writable). The actual animation files
(.fbx/.vrma) are stored client-side to avoid network timing issues during
playback - the server itself no longer sends anything to clients.
"""

import json
import logging
import os
import re
import sys
import time
from pathlib import Path

# Standalone script (no bootstrap like main_chat.py) - add PROJECT_ROOT to
# sys.path itself to read services_config.yaml via config_hub instead of a
# hardcoded port (single source of truth, see there).
_PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(_PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(_PROJECT_ROOT))
import uvicorn
from fastapi import Body, Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field, field_validator

from config_hub.config_hub import HUB
from config_hub.security import require_api_key

# ---------- Logging ----------
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(message)s",
    datefmt="%H:%M:%S",
)
logger = logging.getLogger(__name__)

# ---------- Configuration ----------
HOST = os.environ.get("ANIMATION_SERVER_HOST", "0.0.0.0")
PORT = int(os.environ.get("ANIMATION_SERVER_PORT", str(HUB.get_service_port("animation_server", 8002))))
MANIFESTS_DIR = Path(__file__).resolve().parent / "manifests"
MANIFESTS_DIR.mkdir(exist_ok=True)
POSES_DIR = Path(__file__).resolve().parent / "poses"
# Animation files (.fbx / .vrma) that live client-side; listed for the debug menu.
CLIENT_ANIMATIONS_DIR = Path(
    os.environ.get("NOVA_CLIENT_ANIMATIONS_DIR", _PROJECT_ROOT / "client" / "src" / "animations")
)
ANIMATION_FILE_TYPES = {".fbx": "mixamo", ".vrma": "vrma"}
POSES_DIR.mkdir(exist_ok=True)
# Custom timeline animations (Animations tab -> Custom animations): one JSON file per clip / sequence.
CLIPS_DIR = Path(__file__).resolve().parent / "clips"
SEQUENCES_DIR = Path(__file__).resolve().parent / "sequences"
CLIPS_DIR.mkdir(exist_ok=True)
SEQUENCES_DIR.mkdir(exist_ok=True)
CLIP_FILE_MAX_BYTES = 2_000_000
CACHE_TTL_SECONDS = 5.0


# ---------- Pydantic models ----------
class AnimationManifest(BaseModel):
    """Manifest of a single client-side animation.

    The `name` prefix determines the category/behavior on the client:
      - "idle_"    -> part of the random idle pool, runs in a loop.
      - otherwise  -> selectable by the LLM via animation_name, runs once.
    """

    name: str
    version: str = "1.0"
    description: str = ""
    AnimationPath: str
    tags: list[str] = Field(default_factory=list)
    FacialExpressions: dict[str, float] = Field(default_factory=dict)
    VokalExpressions: dict[str, float] = Field(default_factory=dict)


# ---------- Poses ----------
POSE_BONES = frozenset(
    {
        "neck",
        "head",
        "chest",
        "upperChest",
        "leftShoulder",
        "rightShoulder",
        "leftUpperArm",
        "leftLowerArm",
        "leftHand",
        "rightUpperArm",
        "rightLowerArm",
        "rightHand",
        "leftThumbMetacarpal",
        "leftThumbProximal",
        "leftThumbIntermediate",
        "leftThumbDistal",
        "leftIndexProximal",
        "leftIndexIntermediate",
        "leftIndexDistal",
        "leftMiddleProximal",
        "leftMiddleIntermediate",
        "leftMiddleDistal",
        "leftRingProximal",
        "leftRingIntermediate",
        "leftRingDistal",
        "leftLittleProximal",
        "leftLittleIntermediate",
        "leftLittleDistal",
        "rightThumbMetacarpal",
        "rightThumbProximal",
        "rightThumbIntermediate",
        "rightThumbDistal",
        "rightIndexProximal",
        "rightIndexIntermediate",
        "rightIndexDistal",
        "rightMiddleProximal",
        "rightMiddleIntermediate",
        "rightMiddleDistal",
        "rightRingProximal",
        "rightRingIntermediate",
        "rightRingDistal",
        "rightLittleProximal",
        "rightLittleIntermediate",
        "rightLittleDistal",
        "hips",
        "spine",
        "leftUpperLeg",
        "leftLowerLeg",
        "rightUpperLeg",
        "rightLowerLeg",
        "leftFoot",
        "leftToes",
        "rightFoot",
        "rightToes",
    }
)
POSE_AXES = frozenset({"x", "y", "z"})
POSE_POSITION_BONES = frozenset({"hips"})
POSE_POSITION_LIMITS = (-10, 10)
POSE_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$")

POSE_ROTATION_LIMITS = (-180, 180)


class PoseDefinition(BaseModel):
    """A debug-menu pose (file ``poses/<id>.json``).

    ``offsets``  - degrees, added on top of the running animation.
    ``absolute`` - degrees, absolute local rotation (Euler XYZ) of the listed bones.
    ``positions`` - local position in meters (currently hips only).
    """

    name: str = Field(min_length=1, max_length=60)
    version: str = Field(default="1.0", max_length=16)
    description: str = Field(default="", max_length=300)
    offsets: dict[str, dict[str, float]] = Field(default_factory=dict)
    absolute: dict[str, dict[str, float]] = Field(default_factory=dict)
    positions: dict[str, dict[str, float]] = Field(default_factory=dict)

    @field_validator("name")
    @classmethod
    def _strip_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("name must not be empty")
        return value

    @field_validator("offsets", "absolute")
    @classmethod
    def _check_bones(cls, value: dict[str, dict[str, float]]) -> dict[str, dict[str, float]]:
        for bone, axes in value.items():
            if bone not in POSE_BONES:
                raise ValueError(f"unknown bone '{bone}'")
            for axis, degrees in axes.items():
                if axis not in POSE_AXES:
                    raise ValueError(f"unknown axis '{axis}' for bone '{bone}'")
                low, high = POSE_ROTATION_LIMITS
                if not low <= degrees <= high:
                    raise ValueError(f"{bone}.{axis} must be between {low:g} and {high:g} degrees")
        return value

    @field_validator("positions")
    @classmethod
    def _check_positions(cls, value: dict[str, dict[str, float]]) -> dict[str, dict[str, float]]:
        low, high = POSE_POSITION_LIMITS
        for bone, axes in value.items():
            if bone not in POSE_POSITION_BONES:
                raise ValueError(f"unknown position bone '{bone}'")
            for axis, meters in axes.items():
                if axis not in POSE_AXES:
                    raise ValueError(f"unknown position axis '{axis}' for bone '{bone}'")
                if not low <= meters <= high:
                    raise ValueError(f"{bone}.{axis} position must be between {low:g} and {high:g} meters")
        return value


def _pose_path(pose_id: str) -> Path:
    if not POSE_ID_RE.fullmatch(pose_id):
        raise HTTPException(status_code=400, detail="Invalid pose id")
    return POSES_DIR / f"{pose_id}.json"


def _read_pose(path: Path) -> PoseDefinition:
    return PoseDefinition(**json.loads(path.read_text(encoding="utf-8")))


# ---------- Manifest Cache ----------
class ManifestCache:
    """Cache for manifest discovery with a TTL."""

    def __init__(self, ttl_seconds: float) -> None:
        self._ttl_seconds = ttl_seconds
        self._names: list[str] = []
        self._last_scan: float = 0.0

    def get_names(self) -> list[str]:
        """Returns all manifest names (filename without .json), cached."""
        now = time.time()
        if self._names and (now - self._last_scan) < self._ttl_seconds:
            return list(self._names)

        self._names = sorted(p.stem for p in MANIFESTS_DIR.glob("*.json"))
        self._last_scan = now
        return list(self._names)

    @staticmethod
    def get_manifest(name: str) -> AnimationManifest | None:
        """Reads a single manifest by name."""
        json_path = MANIFESTS_DIR / f"{name}.json"
        if not json_path.exists():
            return None
        try:
            data = json.loads(json_path.read_text(encoding="utf-8"))
            return AnimationManifest(**data)
        except (OSError, ValueError, TypeError) as e:
            logger.warning(f"[manifest] Error loading {json_path}: {e}")
            return None


# ---------- FastAPI App ----------
app = FastAPI(
    title="Animation Server",
    description="Hosts animation manifests for client-side .fbx/.vrma animations.",
    version="3.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:8080",
        "http://127.0.0.1:8080",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "file://",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

manifest_cache = ManifestCache(CACHE_TTL_SECONDS)


# ---------- REST Endpoints ----------
@app.get("/")
async def root():
    return HTMLResponse(f"""
    <!DOCTYPE html>
    <html>
      <head><title>Animation Server</title></head>
      <body>
        <h1>Animation Server</h1>
        <p>Hosted manifests: {len(manifest_cache.get_names())} | Poses: {len(list(POSES_DIR.glob("*.json")))}</p>
        <p><a href="/docs">API documentation</a> | <a href="/animations/list">List manifests</a></p>
      </body>
    </html>
    """)


@app.get("/health")
async def health():
    return {"status": "ok", "manifest_count": len(manifest_cache.get_names())}


@app.get("/animations/list")
async def list_animations():
    """Lists all available animations with their full manifest.

    Returns ALL manifests (idle_ + gesture_/emotion_) - filtering by
    category is the responsibility of each consumer:
      - LLM prompt (llm_system.py)  -> filters out idle_ (not selectable).
      - Browser client              -> filters ONLY on idle_ (random pool).
    """
    names = manifest_cache.get_names()
    result = []
    for name in names:
        manifest = manifest_cache.get_manifest(name)
        result.append(
            {
                "name": name,
                "manifest": manifest.model_dump() if manifest else None,
            }
        )
    return {"animations": result}


@app.get("/api/manifest/{name}")
async def get_manifest(name: str) -> dict:
    """Returns the full manifest of a single animation.

    Called by the VRM server as soon as the LLM has selected an
    animation_name - the result is embedded into the unified start_animation
    call to the client.
    """
    if "/" in name or "\\" in name or ".." in name:
        raise HTTPException(status_code=400, detail="Invalid animation name")
    manifest = manifest_cache.get_manifest(name)
    if manifest is None:
        raise HTTPException(status_code=404, detail=f"Manifest '{name}' not found")
    return manifest.model_dump()


@app.get("/animations/files")
async def list_animation_files():
    """Lists the .fbx/.vrma files in the client's animations folder (read on every call).

    ``type`` tells the client how to play a file: ``mixamo`` (FBX) or ``vrma``.
    """
    files = []
    if CLIENT_ANIMATIONS_DIR.is_dir():
        for path in sorted(CLIENT_ANIMATIONS_DIR.iterdir(), key=lambda p: p.name.lower()):
            kind = ANIMATION_FILE_TYPES.get(path.suffix.lower())
            if kind and path.is_file():
                files.append({"file": path.name, "type": kind})
    return {"files": files, "directory_found": CLIENT_ANIMATIONS_DIR.is_dir()}


# ---------- Pose endpoints ----------
@app.get("/poses/list")
async def list_poses():
    """Reads all pose files from ``poses/`` (re-read on every call, no cache).

    Invalid files do not abort the list; they are reported under ``errors``.
    """
    poses = []
    errors = []
    for path in sorted(POSES_DIR.glob("*.json"), key=lambda p: p.stem.lower()):
        if not POSE_ID_RE.fullmatch(path.stem):
            errors.append({"file": path.name, "error": "File name: only A-Z, 0-9, _ and - allowed"})
            continue
        try:
            poses.append({"id": path.stem, "pose": _read_pose(path).model_dump()})
        except (OSError, ValueError, TypeError) as e:  # broken JSON/validation -> report instead of aborting
            logger.warning(f"[pose] Failed to load {path}: {e}")
            errors.append({"file": path.name, "error": str(e).splitlines()[0][:200]})
    return {"poses": poses, "errors": errors}


@app.get("/api/poses/{pose_id}")
async def get_pose(pose_id: str) -> dict:
    path = _pose_path(pose_id)
    if not path.exists():
        raise HTTPException(status_code=404, detail=f"Pose '{pose_id}' not found")
    try:
        return {"id": pose_id, "pose": _read_pose(path).model_dump()}
    except Exception as e:
        raise HTTPException(
            status_code=422, detail=f"Pose file is invalid: {str(e).splitlines()[0][:200]}"
        ) from e


@app.put("/api/poses/{pose_id}", dependencies=[Depends(require_api_key)])
async def save_pose(pose_id: str, pose: PoseDefinition) -> dict:
    """Creates or overwrites a pose (atomic: temp file + replace)."""
    path = _pose_path(pose_id)
    data = pose.model_dump()
    tmp = path.with_name(f".{path.name}.tmp")
    tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    os.replace(tmp, path)
    logger.info(f"[pose] saved: {path.name}")
    return {"id": pose_id, "pose": data}


@app.delete("/api/poses/{pose_id}", dependencies=[Depends(require_api_key)])
async def delete_pose(pose_id: str) -> dict:
    path = _pose_path(pose_id)
    if not path.exists():
        raise HTTPException(status_code=404, detail=f"Pose '{pose_id}' not found")
    path.unlink()
    logger.info(f"[pose] deleted: {path.name}")
    return {"deleted": pose_id}


# ---------- Custom timeline animations (one JSON file per clip / sequence) ----------
# The server only stores and serves the files; the client validates and normalizes their content.
_TIMELINE_KINDS = {"clips": CLIPS_DIR, "sequences": SEQUENCES_DIR}


def _timeline_path(kind: str, item_id: str) -> Path:
    if kind not in _TIMELINE_KINDS:
        raise HTTPException(status_code=404, detail="Unknown kind")
    if not POSE_ID_RE.fullmatch(item_id):
        raise HTTPException(status_code=400, detail="Invalid id")
    return _TIMELINE_KINDS[kind] / f"{item_id}.json"


def _list_timeline(kind: str) -> dict:
    items, errors = [], []
    for path in sorted(_TIMELINE_KINDS[kind].glob("*.json"), key=lambda p: p.stem.lower()):
        if not POSE_ID_RE.fullmatch(path.stem):
            errors.append({"file": path.name, "error": "File name must match [A-Za-z0-9][A-Za-z0-9_-]*"})
            continue
        try:
            if path.stat().st_size > CLIP_FILE_MAX_BYTES:
                raise ValueError("file too large")
            data = json.loads(path.read_text(encoding="utf-8"))
            if not isinstance(data, dict):
                raise ValueError("top level must be a JSON object")
            items.append({"id": path.stem, "data": data})
        except (OSError, ValueError) as e:
            errors.append({"file": path.name, "error": str(e).splitlines()[0][:200]})
    return {"items": items, "errors": errors}


@app.get("/timeline/{kind}/list")
async def list_timeline(kind: str) -> dict:
    """Reads all files of a kind (``clips`` | ``sequences``) on every call, no cache."""
    if kind not in _TIMELINE_KINDS:
        raise HTTPException(status_code=404, detail="Unknown kind")
    return _list_timeline(kind)


@app.put("/api/timeline/{kind}/{item_id}", dependencies=[Depends(require_api_key)])
async def save_timeline(kind: str, item_id: str, body: dict = Body(...)) -> dict:  # noqa: B008 - FastAPI dependency idiom
    """Creates or overwrites one clip / sequence file (atomic: temp file + replace)."""
    path = _timeline_path(kind, item_id)
    text = json.dumps(body, indent=2, ensure_ascii=False) + "\n"
    if len(text.encode("utf-8")) > CLIP_FILE_MAX_BYTES:
        raise HTTPException(status_code=413, detail="File too large")
    tmp = path.with_name(f".{path.name}.tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)
    logger.info(f"[timeline] saved {kind}/{path.name}")
    return {"id": item_id}


@app.delete("/api/timeline/{kind}/{item_id}", dependencies=[Depends(require_api_key)])
async def delete_timeline(kind: str, item_id: str) -> dict:
    path = _timeline_path(kind, item_id)
    if not path.exists():
        raise HTTPException(status_code=404, detail=f"'{item_id}' not found")
    path.unlink()
    logger.info(f"[timeline] deleted {kind}/{path.name}")
    return {"deleted": item_id}


# ---------- Main (Start) ----------
if __name__ == "__main__":
    logger.info(f"Starting animation server (manifest host) on {HOST}:{PORT}")
    uvicorn.run(app, host=HOST, port=PORT, reload=False)
