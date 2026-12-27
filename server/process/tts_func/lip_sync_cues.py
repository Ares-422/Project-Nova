"""Generate VRM lip-sync cues from generated TTS audio and spoken text."""

from __future__ import annotations

import json
import logging
import subprocess
import tempfile
import time
from collections.abc import Iterable
from pathlib import Path

logger = logging.getLogger(__name__)

PROJECT_ROOT = Path(__file__).resolve().parents[3]
RHUBARB_EXE = PROJECT_ROOT / "tools" / "Rhubarb-Lip-Sync-1.14.0-Windows" / "rhubarb.exe"

RHUBARB_TO_VRM = {
    "A": {},  # closed lips (P, B, M)
    "B": {"ih": 0.75},
    "C": {"ee": 1.0},
    "D": {"aa": 0.85, "ih": 0.15},
    "E": {"oh": 1.0},
    "F": {"ou": 1.0},
    "X": {},  # rest (pauses)
}


def rhubarb_available() -> bool:
    """True if the Rhubarb executable is installed. Without it, the client analyses the audio itself."""
    return RHUBARB_EXE.is_file()


def generate_lip_sync_cues(
    audio_path: Path,
    text: str,
    *,
    text_lang: str = "en",
    timeout_s: float = 120.0,
) -> list[dict]:
    """Run Rhubarb and return a timeline consumable by LipSyncManager."""
    if not audio_path.is_file():
        logger.warning("[lip-sync] Audio file missing: %s", audio_path)
        return []
    if not rhubarb_available():
        return []
    if not text.strip():
        return []

    started_at = time.perf_counter()
    with tempfile.TemporaryDirectory(prefix="nova-lipsync-") as temp_dir:
        temp = Path(temp_dir)
        dialog_path = temp / "dialog.txt"
        output_path = temp / "cues.json"
        dialog_path.write_text(text, encoding="utf-8")

        recognizer = "pocketSphinx" if text_lang.strip().lower() in {"en", "english"} else "phonetic"
        command = [
            str(RHUBARB_EXE),
            "-f",
            "json",
            "-r",
            recognizer,
            "-d",
            str(dialog_path),
            "--extendedShapes",
            "X",  # without X, pauses are reported as A
            "-o",
            str(output_path),
            str(audio_path),
        ]

        logger.info(
            "[lip-sync] Rhubarb started: recognizer=%s",
            recognizer,
        )
        try:
            result = subprocess.run(
                command,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=timeout_s,
                check=False,
            )
        except subprocess.TimeoutExpired:
            logger.warning("[lip-sync] Rhubarb timed out after %ss", timeout_s)
            return []
        except OSError as exc:
            logger.warning("[lip-sync] Could not start Rhubarb: %s", exc)
            return []

        if result.returncode != 0 or not output_path.is_file():
            detail = (result.stderr or result.stdout or "").strip()
            logger.warning("[lip-sync] Rhubarb failed (%s): %s", result.returncode, detail)
            return []

        try:
            rhubarb = json.loads(output_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            logger.warning("[lip-sync] Invalid Rhubarb JSON: %s", exc)
            return []

    cues = normalize_rhubarb_cues(rhubarb.get("mouthCues", []))
    elapsed_s = time.perf_counter() - started_at
    logger.info(
        "[lip-sync] Rhubarb completed: %d cues in %.2fs",
        len(cues),
        elapsed_s,
    )
    return cues


def normalize_rhubarb_cues(mouth_cues: Iterable[dict]) -> list[dict]:
    """Convert Rhubarb mouth shapes to VRM viseme cues."""
    cues: list[dict] = []
    for cue in mouth_cues:
        start = float(cue.get("start", 0.0))
        end = float(cue.get("end", start))
        if end <= start:
            continue
        shape = str(cue.get("value", "X")).upper()
        cues.append(
            {
                "start": round(start, 3),
                "end": round(end, 3),
                "visemes": RHUBARB_TO_VRM.get(shape, {}),
            }
        )
    return cues
