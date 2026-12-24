import json

import pytest
from fastapi.testclient import TestClient

from goldseam import server
from goldseam.github import GitHubError


@pytest.fixture
def client():
    return TestClient(server.app)


def frames(res):
    return [json.loads(line[6:]) for line in res.text.splitlines() if line.startswith("data: ")]


def test_events_are_streamed_in_order(client, monkeypatch):
    def fake(issue, llm, sandbox, limits, emit):
        emit({"kind": "issue"})
        emit({"kind": "verdict"})

    monkeypatch.setattr(server, "fetch_issue", lambda url: url)
    monkeypatch.setattr(server, "repair", fake)
    assert [f["kind"] for f in frames(client.get("/api/live?issue=x"))] == ["issue", "verdict"]


def test_a_bad_link_is_explained(client, monkeypatch):
    def refuse(url):
        raise GitHubError("That is not a GitHub issue link.")

    monkeypatch.setattr(server, "fetch_issue", refuse)
    assert frames(client.get("/api/live?issue=x")) == [{"kind": "problem", "text": "That is not a GitHub issue link."}]
    assert not client.get("/api/health").json()["busy"]


def test_only_one_run_at_a_time(client):
    with server._busy:
        assert "Another run" in frames(client.get("/api/live?issue=x"))[0]["text"]
