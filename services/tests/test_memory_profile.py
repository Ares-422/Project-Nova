"""Structured profile: key updates, history, due dates, maintenance."""

from datetime import datetime, timedelta

from llm_funcs.memory.store import MemoryStore


def _add(st, text, **kw):
    return st.ingest_operations([{"op": "add", "kind": kw.pop("kind", "fact"), "text": text, **kw}])


def test_same_key_supersedes_and_keeps_history(tmp_path):
    st = MemoryStore(tmp_path / "m.db")
    _add(st, "Mia lives in Hamburg", kind="person", subject="mia", attr="city")
    r = _add(st, "Mia lives in Berlin now", kind="person", subject="mia", attr="city")
    assert r["updated"] == 1
    active = st.list_notes()
    assert [n["text"] for n in active] == ["Mia lives in Berlin now"]
    every = st.list_notes(include_inactive=True)
    old = next(n for n in every if "Hamburg" in n["text"])
    assert old["active"] == 0 and old["superseded_by"] == active[0]["id"]
    assert not st.search_notes("Hamburg")


def test_key_update_with_unrelated_wording_still_replaces(tmp_path):
    """The old fuzzy match would never have merged 'plays guitar' with 'drummer'."""
    st = MemoryStore(tmp_path / "m.db")
    _add(st, "User plays guitar in a band", subject="band", attr="role")
    _add(st, "User is the drummer of the group now", subject="band", attr="role")
    assert [n["text"] for n in st.list_notes()] == ["User is the drummer of the group now"]


def test_generic_subject_never_forms_a_key(tmp_path):
    st = MemoryStore(tmp_path / "m.db")
    _add(st, "User likes jazz music a lot", subject="user", attr="likes")
    _add(st, "User likes hiking in the mountains", subject="user", attr="likes")
    assert len(st.list_notes()) == 2


def test_supersede_keeps_usage_and_importance(tmp_path):
    st = MemoryStore(tmp_path / "m.db")
    _add(st, "Mia lives in Hamburg", kind="person", subject="mia", attr="city", importance=3)
    note_id = st.list_notes()[0]["id"]
    st._mark_used([note_id])
    st._mark_used([note_id])
    _add(st, "Mia lives in Berlin now", kind="person", subject="mia", attr="city")
    new = st.list_notes()[0]
    assert new["uses"] == 2 and new["importance"] == 3


def test_due_date_shows_in_prompt_text(tmp_path):
    st = MemoryStore(tmp_path / "m.db")
    due = datetime.now() + timedelta(days=7)  # relative, so the test never expires
    _add(st, "User has an exam on Friday", kind="moment", due=due.strftime("%Y-%m-%d"))
    shown = f"User has an exam on Friday ({due.strftime('%a %Y-%m-%d')})"
    # Session start: offered as an open loop, not duplicated as a note
    start = st.retrieve("exam friday", include_open_loop=True)
    assert start["open_loops"] == [shown] and start["notes"] == []
    # Later in the conversation: the due date appears as a normal note once the user mentions it
    later = st.retrieve("when is my exam", include_open_loop=False)
    assert later["notes"] == [shown] and later["open_loops"] == []


def test_open_loops_sorted_by_due_and_expired_are_hidden(tmp_path):
    st = MemoryStore(tmp_path / "m.db")
    base = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)
    _add(st, "User has a dentist visit", kind="moment", due=(base + timedelta(days=20)).strftime("%Y-%m-%d"))
    _add(st, "User has a flight to Rome", kind="moment", due=(base + timedelta(days=5)).strftime("%Y-%m-%d"))
    _add(st, "User wants to call his grandmother", kind="thread", open_loop=True)
    loops = st.get_open_loops(now=base)
    assert [entry.split(" (")[0] for entry in loops] == [
        "User has a flight to Rome",
        "User has a dentist visit",
        "User wants to call his grandmother",
    ]
    assert st.get_open_loops(now=base + timedelta(days=30)) == ["User wants to call his grandmother"]


def test_maintain_expires_events_and_merges_duplicates(tmp_path):
    st = MemoryStore(tmp_path / "m.db")
    _add(st, "User had an exam on Monday", kind="moment", due="2026-11-16")
    _add(st, "User plays guitar in a band")
    with st._connect() as c:  # Sneak in a duplicate, bypassing the load path
        c.execute(
            "INSERT INTO notes(kind,text,created_at,updated_at) VALUES('fact','user plays guitar in a band','2000','2000')"
        )
        st._sync_fts(c)
    out = st.maintain(now=datetime(2026, 11, 20))
    assert out["expired"] == 1 and out["merged"] == 1
    assert [n["text"] for n in st.list_notes()] == ["User plays guitar in a band"]


def test_importance_protects_from_pruning(tmp_path):
    st = MemoryStore(tmp_path / "m.db", note_limit=50)
    _add(st, "User is allergic to peanuts severely", importance=3)
    for i in range(55):
        _add(st, f"User owns number{i} unique{i} gadget{i} thing")
    assert any("peanuts" in n["text"] for n in st.list_notes())


def test_forget_matches_by_word_coverage(tmp_path):
    st = MemoryStore(tmp_path / "m.db")
    _add(st, "User has an exam on Friday")
    _add(st, "User plays guitar in a band")
    removed = st.forget("the exam")
    assert [r["text"] for r in removed] == ["User has an exam on Friday"]
    assert st.forget("dragons") == []
    assert [n["text"] for n in st.list_notes()] == ["User plays guitar in a band"]


def test_inspector_api(tmp_path):
    st = MemoryStore(tmp_path / "m.db")
    note_id = st.add_note("fact", "User loves strong black coffee")
    assert st.get_note(note_id)["importance"] == 3
    assert st.edit_note(note_id, "User loves strong green tea") is True
    assert st.search_notes("green tea") and not st.search_notes("coffee")
    try:
        st.edit_note(note_id, "I like tea")
        raise AssertionError("first person must be rejected")
    except ValueError:
        pass
    try:
        st.add_note("fact", "User loves strong green tea")
        raise AssertionError("duplicate must be rejected")
    except ValueError:
        pass
    assert st.delete_note(note_id) is True and st.delete_note(note_id) is False
    assert st.edit_note(note_id, "User loves strong green tea") is False


def test_old_v2_database_is_migrated(tmp_path):
    import sqlite3

    db = tmp_path / "old.db"
    c = sqlite3.connect(db)
    c.executescript("""
        CREATE TABLE notes(id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, text TEXT NOT NULL,
          active INTEGER NOT NULL DEFAULT 1, is_open_loop INTEGER NOT NULL DEFAULT 0,
          uses INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, embedding_json TEXT);
        INSERT INTO notes(kind,text,created_at,updated_at) VALUES('fact','User plays guitar in a band','x','x');
        PRAGMA user_version = 2;
    """)
    c.commit()
    c.close()
    st = MemoryStore(db)
    note = st.list_notes()[0]
    assert (
        note["text"] == "User plays guitar in a band" and note["importance"] == 1 and note["due_at"] is None
    )
    with st._connect() as conn:
        assert conn.execute("PRAGMA user_version").fetchone()[0] == 3
