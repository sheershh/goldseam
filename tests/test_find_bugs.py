from datetime import UTC, datetime

import pytest

from bench.find_bugs import suits

NOW = datetime(2026, 12, 31, tzinfo=UTC)
BODY = (
    "Calling this gives the wrong answer, it should return 2.\n\n```python\nimport tiny\ntiny.last([1, 2])\n```\n"
    + "x" * 150
)
GOOD = {
    "title": "last returns the first item", "body": BODY, "labels": [], "assignees": [], "locked": False,
    "comments": 1, "created_at": "2026-12-01T00:00:00Z",
}  # fmt: skip


def test_a_clear_bug_with_an_example_is_picked():
    assert "2-line example" in suits(GOOD, NOW)
    assert suits(GOOD | {"labels": [{"name": "bug"}]}, NOW).startswith("Labelled as a bug")


@pytest.mark.parametrize(
    "over",
    [
        {"pull_request": {"url": "x"}},
        {"assignees": [{"login": "x"}]},
        {"locked": True},
        {"labels": [{"name": "enhancement"}]},
        {"title": "Feature: add a first function"},
        {"title": "Is this right?"},
        {"comments": 9},
        {"created_at": "2020-01-01T00:00:00Z"},
        {"body": "It should return 2. " * 20},
        {"body": None},
    ],
)
def test_anything_else_is_passed_over(over):
    assert suits(GOOD | over, NOW) is None
