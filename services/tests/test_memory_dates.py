"""Date resolution: relative expressions are made absolute when written."""

from datetime import datetime

import pytest

from llm_funcs.memory import dates

FRIDAY = datetime(2026, 11, 20, 20, 0)  # Friday


@pytest.mark.parametrize(
    "phrase, expected",
    [
        ("friday", "2026-11-27"),  # today is Friday -> the next one
        ("on Friday", "2026-11-27"),
        ("sunday", "2026-11-22"),
        ("tomorrow", "2026-11-21"),
        ("day after tomorrow", "2026-11-22"),
        ("tonight", "2026-11-20"),
        ("next friday", "2026-11-27"),  # Friday of the NEXT calendar week
        ("next monday", "2026-11-23"),
        ("in 3 days", "2026-11-23"),
        ("in two weeks", "2026-12-04"),
        ("in a couple of days", "2026-11-22"),
        ("next week", "2026-11-23"),
        ("this weekend", "2026-11-21"),
        ("next month", "2026-12-01"),
        ("December 5", "2026-12-05"),
        ("5th of december", "2026-12-05"),
        ("January 3", "2027-01-03"),  # already past -> next year
        ("2026-12-01", "2026-12-01"),
    ],
)
def test_resolve(phrase, expected):
    assert dates.resolve_when(phrase, FRIDAY) == expected


@pytest.mark.parametrize("text", ["I sat down", "may I ask", "nothing here", "", None])
def test_no_false_positives(text):
    assert dates.resolve_when(text, FRIDAY) is None


def test_find_date_inside_sentence():
    assert dates.find_date("User has an exam on Friday", FRIDAY) == ("2026-11-27", "on Friday")


def test_month_end_clamping():
    assert dates.resolve_when("in 1 month", datetime(2026, 1, 31)) == "2026-02-28"


def test_expiry_and_upcoming():
    assert dates.is_expired("2026-11-18", FRIDAY)
    assert not dates.is_expired("2026-11-19", FRIDAY)  # 1 day grace period
    assert not dates.is_expired(None, FRIDAY)
    assert dates.is_upcoming("2026-11-20", FRIDAY)
    assert not dates.is_upcoming("2026-11-19", FRIDAY)
    assert dates.describe("2026-11-27") == "Fri 2026-11-27"
    assert dates.describe("garbage") == ""
