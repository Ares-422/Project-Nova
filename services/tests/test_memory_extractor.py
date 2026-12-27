"""Extractor: tolerant parsing, grounding, date resolution."""

import json
from datetime import datetime

from llm_funcs.memory import extractor as ex

FRIDAY = datetime(2026, 11, 20, 20, 0)


def test_parse_accepts_object_array_and_fences():
    ops = [{"op": "add", "kind": "fact", "text": "User plays guitar"}]
    assert ex.parse_operations(json.dumps({"ops": ops})) == ops
    assert ex.parse_operations(json.dumps(ops)) == ops
    assert ex.parse_operations("```json\n" + json.dumps({"ops": ops}) + "\n```") == ops
    assert ex.parse_operations("Sure! Here: " + json.dumps({"ops": ops}) + " Done.") == ops
    assert ex.parse_operations("no json at all") == []
    assert ex.parse_operations("") == []
    assert ex.parse_operations('{"ops": "nope"}') == []


def test_schema_is_an_object_with_ops():
    assert ex.OPS_SCHEMA["type"] == "object" and "ops" in ex.OPS_SCHEMA["required"]
    item = ex.OPS_SCHEMA["properties"]["ops"]["items"]
    assert set(item["properties"]["op"]["enum"]) == {"add", "update", "close"}


def test_when_is_resolved_and_marks_open_loop():
    op = ex.normalize_operation(
        {"op": "add", "kind": "moment", "text": "User has an exam", "when": "friday"}, FRIDAY
    )
    assert op["due"] == "2026-11-27" and op["open_loop"] is True


def test_date_is_found_in_text_when_model_forgot_when():
    op = ex.normalize_operation(
        {"op": "add", "kind": "moment", "text": "User has a dentist appointment tomorrow"}, FRIDAY
    )
    assert op["due"] == "2026-11-21" and op["open_loop"] is True


def test_past_tense_is_not_an_open_loop():
    op = ex.normalize_operation(
        {"op": "add", "kind": "moment", "text": "User felt sad today about work"}, FRIDAY
    )
    assert op["due"] == "2026-11-20" and "open_loop" not in op


def test_subject_and_attr_are_lowercased():
    op = ex.normalize_operation(
        {"op": "add", "kind": "person", "text": "Mia lives in Hamburg", "subject": " Mia ", "attr": "CITY"},
        FRIDAY,
    )
    assert op["subject"] == "mia" and op["attr"] == "city"


def test_prepare_drops_ungrounded_but_keeps_close():
    raw = json.dumps(
        {
            "ops": [
                {"op": "add", "kind": "fact", "text": "User owns a purple helicopter"},
                {"op": "add", "kind": "fact", "text": "User plays guitar in a band"},
                {"op": "close", "kind": "fact", "text": "User has an exam on Friday"},
            ]
        }
    )
    kept, dropped = ex.prepare_operations(raw, ["I play guitar in a band"], FRIDAY)
    assert [o["op"] for o in kept] == ["add", "close"] and dropped == 1


def test_prompt_has_date_notes_and_messages_but_no_example_note():
    prompt = ex.build_prompt(["I play guitar"], ["User likes jazz"], FRIDAY)
    assert "Friday 2026-11-20" in prompt and "User likes jazz" in prompt and "I play guitar" in prompt
    assert "(none yet)" in ex.build_prompt(["hello there friend"], [], FRIDAY)
