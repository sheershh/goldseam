import pytest

from goldseam.workspace import is_test_path, match_ignoring_indent, safe_path


def test_tests_cannot_be_edited(work):
    with pytest.raises(ValueError, match="Test files cannot"):
        work.edit("tests/test_tiny.py", "== 2", "== 3")


@pytest.mark.parametrize("path", ["../etc/passwd", "a/../../b", ".git/config", "/../x"])
def test_paths_cannot_leave_the_repository(path):
    with pytest.raises(ValueError, match="inside"):
        safe_path(path)


def test_edit_that_breaks_syntax_changes_nothing(work):
    with pytest.raises(ValueError, match="break the file"):
        work.edit("tiny.py", "    if items:", "    if items")
    assert work.diff() == ""


def test_ambiguous_edit_is_refused(work):
    with pytest.raises(ValueError, match="appears 2 times"):
        work.edit("tiny.py", "(items", "(things")


def test_wrong_overall_indent_is_corrected(work):
    work.edit(
        "tiny.py", "if items:\n    return items[-1]\nelse:\n    return None", "return items[-1] if items else default"
    )
    assert "+    return items[-1] if items else default" in work.diff()


def test_first_line_trimmed_is_corrected():
    text = "def f():\n    if a:\n        b()\n"
    assert match_ignoring_indent(text, "if a:\n        b()", "if a:\n        c()") == (
        "    if a:\n        b()",
        "    if a:\n        c()",
    )


def test_indent_matching_never_guesses():
    assert match_ignoring_indent("  x = 1\n    x = 1\n", "x = 1", "x = 2") is None
    assert match_ignoring_indent("a\n", "zzz", "b") is None


@pytest.mark.parametrize(
    ("path", "expected"),
    [
        ("tests/a.py", True),
        ("pkg/test_a.py", True),
        ("conftest.py", True),
        ("src/testing_tools.py", False),
        ("latest.py", False),
    ],
)
def test_test_paths(path, expected):
    assert is_test_path(path) is expected


def test_an_ambiguous_edit_says_where_the_matches_are(work):
    with pytest.raises(ValueError, match=r"appears 2 times in tiny.py, at lines 7, 13"):
        work.edit("tiny.py", "return items[", "return list(items)[")
