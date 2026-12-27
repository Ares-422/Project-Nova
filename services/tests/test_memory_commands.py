"""'remember that ...' / 'forget ...' are recognized by rule (no LLM)."""

import pytest

from llm_funcs.memory.commands import parse_command, to_third_person
from llm_funcs.memory.session import MemorySession


@pytest.mark.parametrize(
    "said, note",
    [
        ("Remember that I have an exam on Friday", "User has an exam on Friday"),
        ("please remember I'm allergic to peanuts", "User is allergic to peanuts"),
        ("Nova, remember that my sister Mia lives in Hamburg", "User's sister Mia lives in Hamburg"),
        ("Remember that I like jazz", "User likes jazz"),
        ("don't forget that I study biology", "User studies biology"),
        ("remember I went to Rome", "User went to Rome"),
        ("Remember that Mia is my sister", "Mia is User's sister"),
    ],
)
def test_remember_is_converted_to_third_person(said, note):
    cmd = parse_command(said)
    assert cmd and cmd.kind == "remember" and cmd.text == note


def test_forget_command():
    cmd = parse_command("Forget about the exam")
    assert cmd and cmd.kind == "forget" and cmd.text == "the exam"


@pytest.mark.parametrize("text", ["I forgot my keys", "How are you?", "", "I remember that day", "x" * 500])
def test_ordinary_text_is_not_a_command(text):
    assert parse_command(text) is None


def test_third_person_verbs():
    assert to_third_person("I watch movies and I fly kites") == "User watches movies and User flies kites"


def test_remember_saves_with_top_importance_and_confirms(tmp_path):
    s = MemorySession(tmp_path / "m.db")
    context, _ = s.retrieve_context("Remember that I have an exam on Friday")
    assert "asked you to remember" in context
    notes = s.store.list_notes()
    assert len(notes) == 1 and notes[0]["importance"] == 3 and notes[0]["source"] == "user"
    assert notes[0]["due_at"] and notes[0]["is_open_loop"] == 1  # Friday was resolved
    # idempotent: the same message again does not create a second note
    s.retrieve_context("Remember that I have an exam on Friday")
    assert len(s.store.list_notes()) == 1


def test_forget_removes_note_and_notepad_entry(tmp_path):
    s = MemorySession(tmp_path / "m.db")
    s.retrieve_context("Remember that I play guitar in a band")
    assert s.store.stats()["active_notes"] == 1 and len(s.notepad) == 1
    context, _ = s.retrieve_context("Forget about the guitar")
    assert "deleted" in context
    assert s.store.stats()["active_notes"] == 0 and len(s.notepad) == 0


def test_forget_unknown_says_nothing_was_saved(tmp_path):
    s = MemorySession(tmp_path / "m.db")
    context, _ = s.retrieve_context("Forget about my dragon")
    assert "nothing saved" in context


def test_commands_are_not_sent_to_the_notepad_llm(tmp_path):
    calls = []

    class Spy:
        def get_response(self, *a, **k):
            calls.append(1)
            raise AssertionError("must not be called")

    s = MemorySession(tmp_path / "m.db", ai_client=Spy())
    s.retrieve_context("Remember that I have an exam on Friday")
    s.record("Remember that I have an exam on Friday", "Sure!")
    assert calls == [] and s._pending_note_messages == []  # commands never go to the notepad LLM
