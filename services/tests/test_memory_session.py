"""MemorySession: notepad -> long-term store -> episode, recovery, budget, worker."""

import json
import re
import time
from types import SimpleNamespace

from llm_funcs.memory.session import MemorySession


def _resp(text):
    return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=text))])


class ScriptedLLM:
    """Answers depending on the task: JSON ops (format=...), session summary or gist."""

    def __init__(self, ops=None, summary="User talked about an exam and felt nervous.", delay=0.0):
        self.ops, self.summary, self.delay = ops or [], summary, delay
        self.calls = []

    def get_response(self, messages, **kwargs):
        self.calls.append(kwargs)
        if self.delay:
            time.sleep(self.delay)
        if kwargs.get("format"):
            return _resp(json.dumps({"ops": self.ops}))
        if "session" in messages[0]["content"]:
            return _resp(self.summary)
        return _resp("gist")


def _wait(s, timeout=5):
    t = s._background_thread
    if t:
        t.join(timeout)


EXAM = [{"op": "add", "kind": "moment", "text": "User has an exam on Friday", "when": "friday"}]


def test_notepad_collects_notes_after_each_turn(tmp_path):
    llm = ScriptedLLM(ops=EXAM)
    s = MemorySession(tmp_path / "m.db", ai_client=llm)
    s.record("I have an exam on Friday and I am nervous", "Good luck!")
    _wait(s)
    assert re.match(r"User has an exam on Friday \(due \d{4}-\d{2}-\d{2}\)", s.notepad.lines()[0])
    context, _ = s.retrieve_context("How was your day")
    assert "Notes from this conversation so far" in context and "exam on Friday" in context
    # long-term store is still untouched during the session
    assert s.store.stats()["active_notes"] == 0
    assert llm.calls[0]["format"]["type"] == "object"  # JSON schema is sent along
    assert llm.calls[0]["temperature"] <= 0.3


def test_small_talk_costs_no_llm_call(tmp_path):
    llm = ScriptedLLM(ops=EXAM)
    s = MemorySession(tmp_path / "m.db", ai_client=llm)
    s.record("hi there", "Hello!")
    assert s._background_thread is None and llm.calls == []


def test_notepad_survives_a_crash_on_disk(tmp_path):
    s = MemorySession(tmp_path / "m.db", ai_client=ScriptedLLM(ops=EXAM))
    s.record("I have an exam on Friday and I am nervous", "Good luck!")
    _wait(s)
    saved = json.loads((tmp_path / "session_notepad.json").read_text(encoding="utf-8"))
    assert saved["entries"][0]["text"] == "User has an exam on Friday"


def test_close_promotes_notes_and_writes_episode(tmp_path):
    s = MemorySession(tmp_path / "m.db", ai_client=ScriptedLLM(ops=EXAM))
    s.record("I have an exam on Friday and I am nervous", "Good luck!")
    s.record("It is the biology exam this time", "Nice!")
    stats = s.close(timeout=5)
    assert stats["active_notes"] == 1 and stats["episodes"] == 1
    assert s.store.list_notes()[0]["source"] == "notepad"
    assert s.store.last_episode()["summary"].startswith("User talked about an exam")
    assert (
        not (tmp_path / "session_notepad.json").exists()
        or json.loads((tmp_path / "session_notepad.json").read_text())["entries"] == []
    )
    assert s.close(timeout=1) == stats  # idempotent


def test_next_session_sees_the_episode_and_the_open_loop(tmp_path):
    first = MemorySession(tmp_path / "m.db", ai_client=ScriptedLLM(ops=EXAM))
    first.record("I have an exam on Friday and I am nervous", "Good luck!")
    first.record("It is the biology exam this time", "Nice!")
    first.close(timeout=5)

    second = MemorySession(tmp_path / "m.db")
    context, _ = second.retrieve_context("Hello")
    assert "[earlier session]" in context and "talked about an exam" in context
    assert "Open loop" in context and "exam on Friday" in context
    second.record("I passed the biology exam finally", "Congrats!")
    again, _ = second.retrieve_context("Thanks")
    assert "Open loop" not in again  # only once per session


def test_interrupted_session_is_recovered_at_next_start(tmp_path):
    s = MemorySession(tmp_path / "m.db", ai_client=ScriptedLLM(ops=EXAM))
    s.record("I have an exam on Friday and I am nervous", "Good luck!")
    _wait(s)
    del s  # no close(): crash
    again = MemorySession(tmp_path / "m.db")
    stats = again.stats()
    assert stats["active_notes"] == 1 and stats["episodes"] == 1 and stats["notepad_lines"] == 0
    assert "Interrupted session" in again.store.last_episode()["summary"]


def test_close_never_hangs_on_stalled_summary(tmp_path):
    s = MemorySession(tmp_path / "m.db", ai_client=ScriptedLLM(ops=EXAM, delay=3))
    s.record("I have an exam on Friday and I am nervous", "Good luck!")
    s.record("It is the biology exam this time", "Nice!")
    t0 = time.time()
    s.close(timeout=0.4)
    assert time.time() - t0 < 2.5


def test_failed_notepad_update_does_not_spin_and_retries_with_next(tmp_path):
    class Down:
        calls = 0

        def get_response(self, *_a, **_k):
            Down.calls += 1
            raise ConnectionError("down")

    s = MemorySession(tmp_path / "m.db", ai_client=Down())
    s.record("I have an exam on Friday and I am nervous", "Good luck!")
    _wait(s)
    assert Down.calls == 1  # no endless loop
    s.record("It is the biology exam this time", "Nice!")
    _wait(s)
    assert Down.calls == 2


def test_notepad_ops_are_grounded_and_valid(tmp_path):
    bad = [
        {"op": "add", "kind": "fact", "text": "User owns a purple helicopter"},
        {"op": "add", "kind": "fact", "text": "I like pizza a lot"},
        {"op": "add", "kind": "fact", "text": "User plays guitar in a band"},
    ]
    s = MemorySession(tmp_path / "m.db", ai_client=ScriptedLLM(ops=bad))
    s.record("I play guitar in a band every weekend", "Cool!")
    _wait(s)
    assert s.notepad.lines() == ["User plays guitar in a band"]


def test_notepad_update_replaces_by_subject_attr_and_respects_limit(tmp_path):
    ops1 = [{"op": "add", "kind": "person", "text": "Mia lives in Hamburg", "subject": "mia", "attr": "city"}]
    llm = ScriptedLLM(ops=ops1)
    s = MemorySession(tmp_path / "m.db", ai_client=llm, notepad_max_lines=3)
    s.record("My friend Mia lives in Hamburg right now", "Nice")
    _wait(s)
    llm.ops = [
        {
            "op": "update",
            "kind": "person",
            "text": "Mia lives in Berlin now",
            "subject": "mia",
            "attr": "city",
        }
    ]
    s.record("Mia moved and she lives in Berlin now", "Wow")
    _wait(s)
    assert s.notepad.lines() == ["Mia lives in Berlin now"]


def test_notepad_limit_drops_oldest_first(tmp_path):
    from llm_funcs.memory.notepad import Notepad

    pad = Notepad(None, max_lines=3)
    for i in range(5):
        pad.apply(
            [{"op": "add", "kind": "fact", "text": f"User owns number{i} unique{i} gadget{i} thing"}],
            [f"I own number{i} unique{i} gadget{i} thing"],
        )
    assert len(pad) == 3 and "number0" not in " ".join(pad.lines()) and "number4" in " ".join(pad.lines())


def test_prompt_budget_limits_context_but_keeps_core_card_and_loops(tmp_path):
    s = MemorySession(tmp_path / "m.db", core_card_path=tmp_path / "core.txt", prompt_budget_chars=500)
    s.store.ingest_operations(
        [
            {"op": "add", "kind": "person", "text": "Mia is the sister of the user", "importance": 3},
            {"op": "add", "kind": "moment", "text": "User has a dentist visit", "due": "2099-01-01"},
        ]
        + [
            {"op": "add", "kind": "fact", "text": f"User likes topic{i} number{i} stuff{i} games"}
            for i in range(30)
        ]
    )
    context, _ = s.retrieve_context("tell me about topic1 topic2 topic3 stuff1 stuff2")
    assert len(context) <= 560
    assert "Core card" in context and "Open loop" in context and "dentist" in context


def test_in_session_compaction_does_not_absorb_the_previous_gist(tmp_path):
    s = MemorySession(tmp_path / "m.db", max_messages=4, evict_messages=2)
    s.seed(
        [
            {"role": "user", "content": "yesterday I talked about my sister and her wedding plans"},
            {"role": "assistant", "content": "ok"},
        ]
    )
    for i in range(4):
        s.record(f"today message number {i} about cooking pasta", f"reply {i}")
    _wait(s)
    assert s._in_session_gist and "wedding" not in s.gist
    context, _ = s.retrieve_context("pasta")
    assert "[earlier session]" not in context and "Earlier in this session" in context


def test_legacy_mode_without_notepad_still_extracts_in_batches(tmp_path):
    llm = ScriptedLLM(ops=EXAM)
    s = MemorySession(tmp_path / "m.db", ai_client=llm, notepad_enabled=False, extract_every_turns=2)
    s.record("I have an exam on Friday and I am nervous", "Good luck!")
    assert llm.calls == []
    s.record("It is the biology exam this time", "Nice!")
    _wait(s)
    assert s.store.stats()["active_notes"] == 1 and len(s.notepad) == 0


def test_inspect_payload(tmp_path):
    s = MemorySession(tmp_path / "m.db", ai_client=ScriptedLLM(ops=EXAM))
    s.record("I have an exam on Friday and I am nervous", "Good luck!")
    _wait(s)
    s.retrieve_context("exam")
    data = s.inspect()
    assert set(data) == {"stats", "core_card", "notes", "notepad", "episodes", "last_retrieval"}
    assert data["last_retrieval"]["query"] == "exam" and data["notepad"][0]["text"].startswith("User has")


def test_short_followup_uses_previous_user_message_for_search(tmp_path):
    s = MemorySession(tmp_path / "m.db")
    s.store.ingest_operations([{"op": "add", "kind": "person", "text": "Mia is the sister of the user"}])
    s.record("Let me tell you about my sister Mia today", "Sure")
    context, _ = s.retrieve_context("and her?")
    assert "Mia is the sister" in context
