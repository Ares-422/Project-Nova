from llm_funcs.memory.session import MemorySession
from llm_funcs.memory.store import MemoryStore


def test_seed_not_live_history(tmp_path):
    s = MemorySession(tmp_path / "m.db", core_card_path=tmp_path / "c.txt")
    s.seed([{"role": "user", "content": "Hello"}, {"role": "assistant", "content": "Hi Coco"}] * 3)
    assert s.history_snapshot() == []
    ctx, hist = s.retrieve_context("Hello")
    assert hist == [] and "[earlier session]" not in ctx  # greetings carry no information
    s.seed(
        [
            {"role": "user", "content": "I have an exam on Friday and I am nervous"},
            {"role": "assistant", "content": "SECRET-NOVA-LINE"},
        ]
    )
    ctx, _ = s.retrieve_context("Hello")
    assert "[earlier session]" in ctx and "exam on Friday" in ctx and "SECRET-NOVA-LINE" not in ctx
    s.record("Hey", "Hi")
    assert len(s.history_snapshot()) == 2
    assert len(s.persistable_history()) == 4


def test_retrieval_prefers_better_match(tmp_path):
    st = MemoryStore(tmp_path / "m.db")
    st.ingest_operations(
        [
            {"op": "add", "kind": "person", "text": "User has a sister named Mia who lives in Hamburg"},
            {"op": "add", "kind": "fact", "text": "User has an exam on Friday"},
        ]
    )
    assert any("Mia" in n["text"] for n in st.search_notes("how is your sister Mia"))
    assert any("exam" in n["text"] for n in st.search_notes("my exam on friday"))


def test_first_person_notes_rejected_and_cleaned(tmp_path):
    st = MemoryStore(tmp_path / "m.db", core_card_path=tmp_path / "c.txt")
    r = st.ingest_operations(
        [
            {"op": "add", "kind": "fact", "text": "I am good"},
            {"op": "add", "kind": "fact", "text": "User plays guitar in a band"},
        ]
    )
    assert r["added"] == 1 and r["skipped"] == 1
    # a stale bad note from an older version is ignored on read and in the card
    with st._connect() as c:
        c.execute("INSERT INTO notes(kind,text,created_at,updated_at) VALUES('fact','I am good','x','x')")
        st._sync_fts(c)
    assert st.search_notes("good") == []
    assert "I am good" not in st.rebuild_core_card()


def test_hallucinated_notes_rejected(tmp_path):
    from llm_funcs.memory.store import is_valid_note

    assert not is_valid_note("User is a conversational AI assistant")
    assert not is_valid_note("User has a knowledge cutoff of December 2023")
    assert is_valid_note("User has an exam on Friday")


def test_extraction_grounding_and_migration(tmp_path):
    s = MemorySession(tmp_path / "m.db", core_card_path=tmp_path / "c.txt")
    assert s._is_grounded("User has an exam on Friday", ["I have an exam on Friday"])
    assert not s._is_grounded("User is a conversational assistant", ["Hello there my friend"])
    import sqlite3

    db = tmp_path / "old.db"
    c = sqlite3.connect(db)
    c.execute(
        "CREATE TABLE notes (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, text TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, is_open_loop INTEGER NOT NULL DEFAULT 0, uses INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, embedding_json TEXT)"
    )
    c.execute(
        "INSERT INTO notes(kind,text,created_at,updated_at) VALUES('fact','User is a conversational AI assistant','x','x')"
    )
    c.commit()
    c.close()
    MemoryStore(db)
    check = sqlite3.connect(db)
    try:
        assert check.execute("SELECT active FROM notes").fetchone()[0] == 0
    finally:
        check.close()


def test_trim_incomplete():
    from llm_funcs.core.chat_loop import _trim_incomplete

    assert (
        _trim_incomplete("Hello there, nice to see you. How have you been doing late")
        == "Hello there, nice to see you."
    )
    assert _trim_incomplete("All good.") == "All good."


def test_limit_sentences_keeps_tags():
    from llm_funcs.shared.output_tags import limit_sentences

    t = "[EMOTION:calm 0.8][EXPRESSION:happy 0.7]Hi there! How are you? [EXPRESSION:neutral 0.3]Fine. Really, really long rest. More."
    assert (
        limit_sentences(t, 3)
        == "[EMOTION:calm 0.8][EXPRESSION:happy 0.7]Hi there! How are you? [EXPRESSION:neutral 0.3]Fine."
    )
    assert limit_sentences("[ANIMATION:look.at]One. Two. Three.", 2) == "[ANIMATION:look.at]One. Two."
    assert limit_sentences("One. Two.", 5) == "One. Two."
    assert limit_sentences("One. Two.", 0) == "One. Two."


# --------------------------------------------------------------------------- #
#  Stabilitaets-Regressionstests                                              #
# --------------------------------------------------------------------------- #


def _fts_ids(store):
    with store._connect() as c:
        return {r[0] for r in c.execute("SELECT rowid FROM notes_fts")}


def test_fts_index_follows_writes_incrementally(tmp_path):
    st = MemoryStore(tmp_path / "m.db")
    st.ingest_operations([{"op": "add", "kind": "fact", "text": "User plays guitar in a band"}])
    assert len(_fts_ids(st)) == 1
    st.ingest_operations(
        [
            {
                "op": "update",
                "kind": "fact",
                "target": "User plays guitar in a band",
                "text": "User plays drums in a band",
            }
        ]
    )
    # old knowledge is neither active nor searchable, the index contains only active notes
    assert all("guitar" not in n["text"] for n in st.search_notes("guitar band"))
    assert any("drums" in n["text"] for n in st.search_notes("drums band"))
    with st._connect() as c:
        active = {r[0] for r in c.execute("SELECT id FROM notes WHERE active = 1")}
    assert _fts_ids(st) == active
    st.ingest_operations([{"op": "close", "kind": "fact", "target": "User plays drums in a band"}])
    assert _fts_ids(st) == set()


def test_connections_are_closed(tmp_path):
    import sqlite3

    st = MemoryStore(tmp_path / "m.db")
    with st._connect() as conn:
        pass
    try:
        conn.execute("SELECT 1")
        raise AssertionError("connection should be closed")
    except sqlite3.ProgrammingError:
        pass


def test_connect_rolls_back_on_error(tmp_path):
    st = MemoryStore(tmp_path / "m.db")
    try:
        with st._connect() as c:
            c.execute("INSERT INTO notes(kind,text,created_at,updated_at) VALUES('fact','x y z w','x','x')")
            raise RuntimeError("boom")
    except RuntimeError:
        pass
    with st._connect() as c:
        assert c.execute("SELECT COUNT(*) FROM notes").fetchone()[0] == 0


def test_umlauts_are_searchable(tmp_path):
    st = MemoryStore(tmp_path / "m.db")
    st.ingest_operations(
        [{"op": "add", "kind": "fact", "text": "User studies Südtirol history at Universität Köln"}]
    )
    assert st.search_notes("Universität Köln")
    assert st.search_notes("Südtirol")


def test_duplicate_inside_one_batch_is_detected(tmp_path):
    st = MemoryStore(tmp_path / "m.db")
    r = st.ingest_operations(
        [
            {"op": "add", "kind": "fact", "text": "User plays guitar in a local band"},
            {"op": "add", "kind": "fact", "text": "User plays guitar in a local band tonight"},
        ]
    )
    assert r["added"] == 1


def test_retrieve_survives_usage_update_failure(tmp_path, monkeypatch):
    import sqlite3

    st = MemoryStore(tmp_path / "m.db")
    st.ingest_operations([{"op": "add", "kind": "fact", "text": "User has an exam on Friday"}])

    def boom(_ids):
        raise sqlite3.OperationalError("database is locked")

    monkeypatch.setattr(st, "_mark_used", boom)
    assert st.retrieve("my exam on friday")["notes"] == ["User has an exam on Friday"]


def test_core_card_written_atomically(tmp_path):
    card = tmp_path / "c.txt"
    st = MemoryStore(tmp_path / "m.db", core_card_path=card)
    st.ingest_operations([{"op": "add", "kind": "person", "text": "Mia is the sister of the user"}])
    assert "Mia" in card.read_text(encoding="utf-8")
    assert not (tmp_path / "c.txt.tmp").exists()


def test_note_limit_prunes_and_index_stays_consistent(tmp_path):
    st = MemoryStore(tmp_path / "m.db", note_limit=50)
    st.ingest_operations(
        [
            {"op": "add", "kind": "fact", "text": f"User owns number{i} unique{i} gadget{i} thing"}
            for i in range(60)
        ]
    )
    assert st.stats()["active_notes"] == 50
    with st._connect() as c:
        active = {r[0] for r in c.execute("SELECT id FROM notes WHERE active = 1")}
    assert _fts_ids(st) == active


def test_close_does_not_hang_on_stalled_llm(tmp_path):
    import threading
    import time

    class Stalled:
        def get_response(self, *_a, **_k):
            time.sleep(5)
            raise RuntimeError("late")

    s = MemorySession(tmp_path / "m.db", ai_client=Stalled(), extract_every_turns=1)
    s.record("I have an exam on Friday and I am nervous", "Good luck")
    t0 = time.time()
    s.close(timeout=0.3)
    assert time.time() - t0 < 3
    assert threading.active_count() >= 1


def test_failed_extraction_is_retried_not_lost(tmp_path):
    """Notepad mode: a failed update keeps the message for the next attempt, without spinning."""

    class Flaky:
        calls = 0

        def get_response(self, *_a, **_k):
            Flaky.calls += 1
            raise ConnectionError("llm down")

    s = MemorySession(tmp_path / "m.db", ai_client=Flaky())
    s.record("I have an exam on Friday and I am nervous", "Good luck")
    s.close(timeout=5)
    assert Flaky.calls >= 1
    assert any("exam" in m for m in s._retry_note_messages)


def test_failed_legacy_extraction_is_retried_not_lost(tmp_path):
    class Flaky:
        def get_response(self, *_a, **_k):
            raise ConnectionError("llm down")

    s = MemorySession(tmp_path / "m.db", ai_client=Flaky(), extract_every_turns=1, notepad_enabled=False)
    s.record("I have an exam on Friday and I am nervous", "Good luck")
    s.close(timeout=5)
    assert any("exam" in m for m in s._pending_user_messages)


def test_embedder_accessor_is_none_without_semantic(tmp_path):
    s = MemorySession(tmp_path / "m.db")
    assert s.get_embedder() is None


def test_semantic_embeddings_written_after_commit(tmp_path):
    import numpy as np

    class FakeEmbedder:
        def encode(self, text, normalize_embeddings=True):
            v = np.array([1.0 if "exam" in text.lower() else 0.0, 1.0 if "guitar" in text.lower() else 0.0])
            return v / (np.linalg.norm(v) or 1.0)

    st = MemoryStore(tmp_path / "m.db", semantic_enabled=True, semantic_min_score=0.5)
    st._embedder = FakeEmbedder()
    st.ingest_operations(
        [
            {"op": "add", "kind": "fact", "text": "User has an important exam soon"},
            {"op": "add", "kind": "fact", "text": "User plays guitar in a band"},
        ]
    )
    with st._connect() as c:
        assert c.execute("SELECT COUNT(*) FROM notes WHERE embedding_json IS NOT NULL").fetchone()[0] == 2
    # no lexical match, but semantically fitting
    assert any("exam" in n["text"] for n in st._semantic_candidates("exam", set()))
