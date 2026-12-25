import embedder
import store


def test_a_repo_is_searchable_then_ready(make, shelf):
    store.build("a_b", "1" * 40, "facts", [make("one", "code"), make("t.js", "x", kind="test", file="test/t.js")])
    status = store.status("a_b")
    assert (status["status"], status["embedded"], status["total"]) == ("ready", 1, 1)  # tests get no vector
    store._loaded.clear()  # as after a restart
    index = store.load("a_b")
    assert [c["name"] for c in index.chunks] == ["one", "t.js"] and index.overview == "facts"
    assert abs(index.vectors[0]).sum() > 0


def test_only_changed_code_is_embedded_again(make, shelf):
    first = [make("one", "code one"), make("two", "code two", start=10)]
    store.build("a_b", "1" * 40, "", first)
    # "two" moved down without changing, "one" was edited.
    store.build("a_b", "2" * 40, "", [make("one", "code one edited"), make("two", "code two", start=30)])
    assert shelf == [2, 1]
    assert store.status("a_b")["commit"] == "2" * 40
    assert store.load("a_b").chunks[1]["startLine"] == 30


def test_a_new_commit_is_noticed(make, shelf):
    store.build("a_b", "1" * 40, "", [make("one", "code")])
    assert store.is_current("a_b", "1" * 40)
    assert not store.is_current("a_b", "2" * 40)


def test_a_better_reader_refreshes_the_index_without_new_vectors(make, shelf):
    store.build("a_b", "1" * 40, "", [make("one", "code")], reader=1)
    assert not store.is_current("a_b", "1" * 40, reader=2)
    store.build("a_b", "1" * 40, "", [make("one", "code", calledBy=["two"])], reader=2)
    assert store.is_current("a_b", "1" * 40, reader=2)
    assert store.load("a_b").chunks[0]["calledBy"] == ["two"]
    assert shelf == [1], "the code is the same, so its vector is kept"


def test_running_out_of_quota_keeps_the_repo_searchable(make, shelf, monkeypatch):
    def broke(texts):
        raise RuntimeError("quota")
        yield

    monkeypatch.setattr(embedder, "embed_documents", broke)
    store.build("a_b", "1" * 40, "", [make("one", "code")])
    status = store.status("a_b")
    assert status["status"] == "searchable" and status["working"] is False
    assert not store.is_current("a_b", "1" * 40)  # so the next visit carries on


def test_a_failed_build_keeps_the_old_index(make, shelf):
    store.build("a_b", "1" * 40, "", [make("one", "code")])
    store.build("a_b", "2" * 40, "", [{"id": "bad"}])
    assert store.load("a_b").chunks[0]["name"] == "one"


def test_repos_do_not_mix(make, shelf):
    store.build("a_b-c", "1" * 40, "", [make("one", "code")])
    store.build("a_b_c", "1" * 40, "", [make("two", "code")])
    assert store.load("a_b-c").chunks[0]["name"] == "one"
