"""Retrieval eval: measures recall and false positives of the note search on fixed examples.

Verbose:  pytest dev_tools/tests/memory_eval -s
Run after every change to ranking/thresholds (min_score, weights, stop words):
if recall drops or the false-positive rate rises beyond the limits in cases.json, the test fails.
"""

import json
from pathlib import Path

import pytest

from llm_funcs.memory.store import MemoryStore

DATA = json.loads((Path(__file__).parent / "cases.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def store(tmp_path_factory):
    st = MemoryStore(tmp_path_factory.mktemp("eval") / "m.db")
    st.ingest_operations([{"op": "add", **note} for note in DATA["notes"]])
    return st


def _recalled(store, query):
    return [n for n in store.retrieve(query, include_open_loop=False)["notes"]]


def test_eval_report(store):
    hits = misses = false_pos = negatives = positives = 0
    lines = []
    for case in DATA["cases"]:
        got = _recalled(store, case["query"])
        expect = case["expect"]
        if expect:
            positives += 1
            found = all(any(e.lower() in g.lower() for g in got) for e in expect)
            hits += found
            misses += not found
            status = "ok  " if found else "MISS"
        else:
            negatives += 1
            clean = not got
            false_pos += not clean
            status = "ok  " if clean else "FP  "
        lines.append(f"{status} {case['query']!r:58} -> {got}")
    recall = hits / positives
    fp_rate = false_pos / negatives
    print("\n" + "\n".join(lines))
    print(
        f"\nrecall={recall:.2f} ({hits}/{positives})  false_positive_rate={fp_rate:.2f} ({false_pos}/{negatives})"
    )
    assert recall >= DATA["thresholds"]["recall"], "Recall too low"
    assert fp_rate <= DATA["thresholds"]["false_positive_rate"], (
        "Too many false positives on small talk / off-topic queries"
    )


def test_important_note_outranks_equal_matches(tmp_path):
    st = MemoryStore(tmp_path / "m.db")
    st.ingest_operations(
        [
            {"op": "add", "kind": "fact", "text": "User likes peanuts butter sandwiches sometimes"},
            {"op": "add", "kind": "fact", "text": "User is allergic to peanuts badly", "importance": 3},
        ]
    )
    first = st.retrieve("peanuts", include_open_loop=False)["notes"][0]
    assert "allergic" in first
