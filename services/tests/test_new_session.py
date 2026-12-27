"""New session after server start: old messages are NOT the running history.

Background: the persisted history used to be loaded at startup via
``MemorySession.seed()`` as the running conversation. As a result the
prompt builder never saw a "new session" (no notice, old mood and
repetition loops stayed in the context, open-loop reminders were skipped).
"""

from __future__ import annotations

import json
import types

from process.llm_funcs.core.history import HistoryMixin
from process.llm_funcs.core.prompt_builder import _NEW_SESSION_NOTICE, PromptBuilderMixin
from process.llm_funcs.core.system import AISystem
from process.llm_funcs.memory.session import MemorySession

OLD = [
    {"role": "user", "content": "Hello", "timestamp": ""},
    {"role": "assistant", "content": "Coco, stop repeating yourself.", "timestamp": ""},
]


class _Builder(PromptBuilderMixin, HistoryMixin):
    """Minimal stand-in for AISystem - only what prompt building needs."""

    def __init__(self, memory_session):
        self.memory_session = memory_session
        self.configs = types.SimpleNamespace(
            char_config={"presets": {"default": {"system_prompt": "You are Nova."}}},
            system_config={"optimization": {"history_limit": 0}},
        )
        self._animation_names = []
        self._session_started_at = ""

    def _update_debug_state(self, **_):
        pass

    def get_vfx_catalog(self):  # provided by AISystem in production
        return {}


def _session(tmp_path):
    return MemorySession(store_path=tmp_path / "mem.sqlite3", ai_client=None)


def test_fresh_session_has_notice_and_no_old_messages(tmp_path):
    builder = _Builder(_session(tmp_path))  # not seeded = default after server start
    msgs = builder._build_api_messages("Hello", OLD)
    assert _NEW_SESSION_NOTICE in msgs[0]["content"]
    assert [m["role"] for m in msgs] == ["system", "user"]
    assert all("Coco" not in m["content"] for m in msgs)


def test_seeded_session_is_still_a_new_session(tmp_path):
    """seed() does NOT load the old history as the running conversation (only as a gist)."""
    session = _session(tmp_path)
    session.seed(OLD)
    msgs = _Builder(session)._build_api_messages("Hello", OLD)
    assert _NEW_SESSION_NOTICE in msgs[0]["content"]
    assert [m["role"] for m in msgs] == ["system", "user"]


def test_notice_only_on_first_turn(tmp_path):
    session = _session(tmp_path)
    builder = _Builder(session)
    session.record("Hello", "Hi there!")
    msgs = builder._build_api_messages("How are you?", OLD)
    assert _NEW_SESSION_NOTICE not in msgs[0]["content"]
    assert [m["content"] for m in msgs[1:]] == ["Hello", "Hi there!", "How are you?"]


def test_open_loop_is_offered_once_at_session_start_even_after_restart(tmp_path):
    fresh = _session(tmp_path)
    fresh.store.ingest_operations(
        [
            {
                "op": "add",
                "kind": "thread",
                "text": "User has a dentist appointment on Friday.",
                "open_loop": True,
            }
        ]
    )
    context, _ = fresh.retrieve_context("Hello")
    assert "dentist" in context
    context, _ = fresh.retrieve_context("Hello again")
    assert "dentist" not in context  # only once per session

    # Restart: the last session's history is available as a gist - the open loop must still show up.
    restarted = _session(tmp_path)
    restarted.seed([{"role": "user", "content": "I have an exam on Friday and I am nervous"}])
    context, _ = restarted.retrieve_context("Hello")
    assert "dentist" in context and "[earlier session]" in context

    # Mid-conversation (history present) it is not delivered late.
    ongoing = _session(tmp_path)
    ongoing.record("How are you doing today", "Fine, thanks")
    context, _ = ongoing.retrieve_context("Hello")
    assert "dentist" not in context


def test_previous_history_is_archived_before_overwrite(tmp_path):
    history = tmp_path / "conversation_history.json"
    history.write_text(json.dumps(OLD), encoding="utf-8")
    fake = types.SimpleNamespace(history_file=str(history))
    fake._previous_history_path = types.MethodType(AISystem._previous_history_path, fake)
    AISystem._archive_previous_history(fake)
    backup = tmp_path / "conversation_history.previous.json"
    assert json.loads(backup.read_text(encoding="utf-8")) == OLD


def test_archive_failure_does_not_crash(tmp_path):
    fake = types.SimpleNamespace(history_file=str(tmp_path / "does_not_exist.json"))
    fake._previous_history_path = types.MethodType(AISystem._previous_history_path, fake)
    AISystem._archive_previous_history(fake)  # must not raise
