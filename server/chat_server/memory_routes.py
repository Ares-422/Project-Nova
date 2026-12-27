"""HTTP API of the memory inspector: list, add, edit and delete what Nova remembers.

All routes require the API key (``require_api_key``), because this is personal data.
Blocking SQLite work runs in the thread pool so the event loop stays responsive.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from config_hub.security import require_api_key


class NoteCreate(BaseModel):
    kind: Literal["fact", "thread", "person", "moment"] = "fact"
    text: str = Field(min_length=1, max_length=300)
    when: str | None = Field(default=None, max_length=40)  # "friday", "2026-12-01", ...


class NoteEdit(BaseModel):
    text: str = Field(min_length=1, max_length=300)


def build_memory_router(get_session: Callable[[], object | None]) -> APIRouter:
    """``get_session`` returns the live MemorySession (or None while the system is starting)."""
    router = APIRouter(prefix="/memory", tags=["memory"], dependencies=[Depends(require_api_key)])

    def session():
        current = get_session()
        if current is None:
            raise HTTPException(status_code=503, detail="Memory system not ready.")
        return current

    @router.get("")
    async def inspect() -> dict:
        return await run_in_threadpool(session().inspect)

    @router.post("/notes", status_code=201)
    async def add_note(body: NoteCreate) -> dict:
        try:
            note_id = await run_in_threadpool(session().store.add_note, body.kind, body.text, body.when)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        return {"id": note_id}

    @router.patch("/notes/{note_id}")
    async def edit_note(note_id: int, body: NoteEdit) -> dict:
        try:
            changed = await run_in_threadpool(session().store.edit_note, note_id, body.text)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        if not changed:
            raise HTTPException(status_code=404, detail="Note not found.")
        return {"status": "ok"}

    @router.delete("/notes/{note_id}")
    async def delete_note(note_id: int) -> dict:
        if not await run_in_threadpool(session().store.delete_note, note_id):
            raise HTTPException(status_code=404, detail="Note not found.")
        return {"status": "ok"}

    @router.delete("/notepad/{index}")
    async def delete_notepad_entry(index: int) -> dict:
        if not await run_in_threadpool(session().notepad.remove_at, index):
            raise HTTPException(status_code=404, detail="Notepad entry not found.")
        return {"status": "ok"}

    @router.delete("/episodes/{episode_id}")
    async def delete_episode(episode_id: int) -> dict:
        if not await run_in_threadpool(session().store.delete_episode, episode_id):
            raise HTTPException(status_code=404, detail="Episode not found.")
        return {"status": "ok"}

    return router
