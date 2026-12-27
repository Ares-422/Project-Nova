"""Resolve relative date phrases ("Friday", "tomorrow", "in 3 days") to absolute dates.

Memory notes live for weeks. "Exam on Friday" is meaningless next Tuesday, so the
phrase is resolved ONCE, at write time, against the date of the message. The small
LLM only has to copy the user's own words; all date arithmetic happens here.

Everything takes ``now`` as a parameter so it is deterministic in tests.
"""

from __future__ import annotations

import re
from datetime import date, datetime, timedelta

_WEEKDAYS = {
    # Only unambiguous forms: "sat", "sun", "mon", "wed" are also ordinary English words.
    "monday": 0,
    "tuesday": 1,
    "tues": 1,
    "wednesday": 2,
    "thursday": 3,
    "thur": 3,
    "thurs": 3,
    "friday": 4,
    "fri": 4,
    "saturday": 5,
    "sunday": 6,
}
_MONTHS = {
    "january": 1,
    "jan": 1,
    "february": 2,
    "feb": 2,
    "march": 3,
    "mar": 3,
    "april": 4,
    "apr": 4,
    "may": 5,
    "june": 6,
    "jun": 6,
    "july": 7,
    "jul": 7,
    "august": 8,
    "aug": 8,
    "september": 9,
    "sep": 9,
    "sept": 9,
    "october": 10,
    "oct": 10,
    "november": 11,
    "nov": 11,
    "december": 12,
    "dec": 12,
}
_NUMBER_WORDS = {
    "a": 1,
    "an": 1,
    "one": 1,
    "two": 2,
    "three": 3,
    "four": 4,
    "five": 5,
    "six": 6,
    "seven": 7,
    "eight": 8,
    "nine": 9,
    "ten": 10,
    "couple": 2,
}

_WD = "|".join(sorted(_WEEKDAYS, key=len, reverse=True))
_MO = "|".join(sorted(_MONTHS, key=len, reverse=True))

_ISO_RE = re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b")
_IN_N_RE = re.compile(
    r"\bin\s+(\d{1,3}|a|an|one|two|three|four|five|six|seven|eight|nine|ten|a couple of)\s+"
    r"(day|days|week|weeks|month|months)\b",
    re.I,
)
_MONTH_DAY_RE = re.compile(rf"\b(?:on\s+)?({_MO})\.?\s+(\d{{1,2}})(?:st|nd|rd|th)?\b", re.I)
_DAY_MONTH_RE = re.compile(rf"\b(?:on\s+)?(\d{{1,2}})(?:st|nd|rd|th)?\s+(?:of\s+)?({_MO})\b", re.I)
_NEXT_WEEKDAY_RE = re.compile(rf"\bnext\s+({_WD})\b", re.I)
_WEEKDAY_RE = re.compile(rf"\b(?:this\s+|on\s+|coming\s+)?({_WD})\b", re.I)
_SIMPLE = [
    (re.compile(r"\bday after tomorrow\b", re.I), 2),
    (re.compile(r"\b(?:tomorrow|tmrw)\b", re.I), 1),
    (re.compile(r"\b(?:today|tonight|this evening|this afternoon|this morning)\b", re.I), 0),
]
_NEXT_WEEK_RE = re.compile(r"\bnext\s+week\b", re.I)
_NEXT_MONTH_RE = re.compile(r"\bnext\s+month\b", re.I)
_WEEKEND_RE = re.compile(r"\b(?:this\s+|the\s+)?weekend\b", re.I)


def _today(now: datetime | date | None) -> date:
    if now is None:
        return datetime.now().date()
    return now.date() if isinstance(now, datetime) else now


def _number(token: str) -> int:
    token = token.lower().replace("a couple of", "couple")
    return int(token) if token.isdigit() else _NUMBER_WORDS.get(token, 1)


def _upcoming_weekday(today: date, weekday: int) -> date:
    """Next occurrence of ``weekday`` strictly after today."""
    return today + timedelta(days=(weekday - today.weekday() - 1) % 7 + 1)


def _add_months(d: date, months: int) -> date:
    month_index = d.month - 1 + months
    year, month = d.year + month_index // 12, month_index % 12 + 1
    day = min(
        d.day,
        [
            31,
            29 if year % 4 == 0 and (year % 100 or year % 400 == 0) else 28,
            31,
            30,
            31,
            30,
            31,
            31,
            30,
            31,
            30,
            31,
        ][month - 1],
    )
    return date(year, month, day)


def _calendar_date(today: date, month: int, day: int) -> date | None:
    """That month/day this year, or next year if it already passed."""
    for year in (today.year, today.year + 1):
        try:
            candidate = date(year, month, day)
        except ValueError:
            return None
        if candidate >= today:
            return candidate
    return None


def find_date(text: str, now: datetime | date | None = None) -> tuple[str, str] | None:
    """Find the first date phrase in ``text``.

    Returns ``(iso_date, matched_phrase)`` or None. Most specific patterns win.
    """
    if not text:
        return None
    today = _today(now)

    if m := _ISO_RE.search(text):
        try:
            return date(int(m[1]), int(m[2]), int(m[3])).isoformat(), m[0]
        except ValueError:
            pass
    if m := _IN_N_RE.search(text):
        n, unit = _number(m[1]), m[2].lower()
        if unit.startswith("day"):
            target = today + timedelta(days=n)
        elif unit.startswith("week"):
            target = today + timedelta(weeks=n)
        else:
            target = _add_months(today, n)
        return target.isoformat(), m[0]
    if m := _MONTH_DAY_RE.search(text):
        if target := _calendar_date(today, _MONTHS[m[1].lower()], int(m[2])):
            return target.isoformat(), m[0]
    if m := _DAY_MONTH_RE.search(text):
        if target := _calendar_date(today, _MONTHS[m[2].lower()], int(m[1])):
            return target.isoformat(), m[0]
    for pattern, offset in _SIMPLE:
        if m := pattern.search(text):
            return (today + timedelta(days=offset)).isoformat(), m[0]
    if m := _NEXT_WEEKDAY_RE.search(text):
        # "next Friday" = the Friday of NEXT calendar week (Mon-Sun).
        next_monday = today + timedelta(days=7 - today.weekday())
        return (next_monday + timedelta(days=_WEEKDAYS[m[1].lower()])).isoformat(), m[0]
    if m := _NEXT_WEEK_RE.search(text):
        return (today + timedelta(days=7 - today.weekday())).isoformat(), m[0]
    if m := _NEXT_MONTH_RE.search(text):
        return _add_months(today.replace(day=1), 1).isoformat(), m[0]
    if m := _WEEKEND_RE.search(text):
        saturday = today + timedelta(days=(5 - today.weekday()) % 7)
        return saturday.isoformat(), m[0]
    if m := _WEEKDAY_RE.search(text):
        word = m[1].lower()
        return _upcoming_weekday(today, _WEEKDAYS[word]).isoformat(), m[0]
    return None


def resolve_when(phrase: str | None, now: datetime | date | None = None) -> str | None:
    """Resolve a (short) date phrase such as "friday" or "2026-12-01" to an ISO date."""
    found = find_date(str(phrase or ""), now)
    return found[0] if found else None


def is_expired(due: str | None, now: datetime | date | None = None, grace_days: int = 1) -> bool:
    """True once ``due`` lies more than ``grace_days`` in the past."""
    if not due:
        return False
    try:
        due_date = date.fromisoformat(str(due)[:10])
    except ValueError:
        return False
    return due_date < _today(now) - timedelta(days=grace_days)


def is_upcoming(due: str | None, now: datetime | date | None = None) -> bool:
    """True if ``due`` is today or later."""
    if not due:
        return False
    try:
        return date.fromisoformat(str(due)[:10]) >= _today(now)
    except ValueError:
        return False


def describe(due: str | None) -> str:
    """'2026-11-27' -> 'Fri 2026-11-27' (empty string for missing/invalid)."""
    try:
        d = date.fromisoformat(str(due)[:10])
    except (TypeError, ValueError):
        return ""
    return f"{d.strftime('%a')} {d.isoformat()}"
