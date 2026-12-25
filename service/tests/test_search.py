import numpy as np

import embedder
from keywords import words
from retrieval import search


def test_names_are_split_into_words_and_stemmed():
    assert "client" in words("clientAddress") and "clientaddress" in words("clientAddress")
    assert words("rendering") == words("render")
    assert "http" in words("parseHTTPHeader") and "header" in words("parseHTTPHeader")
    assert words("how does it do that") == []


def test_tests_do_not_crowd_out_the_source(make, index):
    tests = [make(f"case{i}", "app listen server start port", kind="test", file=f"test/{i}.js") for i in range(60)]
    found = search(index([*tests, make("app.listen", "server listen port")]), "How does the server start to listen?")
    assert found[0]["name"] == "app.listen"
    assert not [c for c in found if c["kind"] == "test"]


def test_tests_are_found_when_asked_for(make, index):
    chunks = [make("app.listen", "server listen"), make("listen.js", "listen server", kind="test", file="test/listen.js")]
    assert "test" in [c["kind"] for c in search(index(chunks), "How is listen tested?")]


def test_a_function_named_in_the_question_comes_first(make, index):
    chunks = [make(f"helper{i}", "send send send reply body", start=i * 10 + 1) for i in range(20)]
    chunks.append(make("res.send", "return 1", start=900))
    assert search(index(chunks), "What does res.send do?")[0]["name"] == "res.send"
    assert search(index(chunks), "What does `send()` do?")[0]["name"] == "res.send"


def test_nested_functions_are_not_shown_twice(make, index):
    outer = make("outer", "render page\nrender inner page\nrender end", start=1)
    inner = make("inner", "render inner page", start=2)
    other = make("other", "render something else", start=50)
    names = [c["name"] for c in search(index([outer, inner, other]), "render page")]
    assert len({"outer", "inner"} & set(names)) == 1 and "other" in names


def test_the_whole_repo_is_explained_from_its_key_pieces(make, index):
    from retrieval import find, is_broad

    for q in ("What does this repo do?", "Explain the architecture", "What problem does this project solve?", "How do all the parts of this project work together?", "How does data travel through the system, from start to finish?", "Why is it built this way?", "What should a new developer on this project read first?"):
        assert is_broad(q), q
    for q in ("How does login work?", "What does this function do?", "How does the scheduler work?"):
        assert not is_broad(q), q
    chunks = [make("noise", "explain architecture system", start=i * 9 + 1) for i in range(12)]
    chunks += [make("startScheduler", "loop", file="worker.js", landmark=True), make("Readme", "It sells tea.", kind="doc", file="README.md", pinned=True),
               make("Learn More", "Learn more about Next.js", kind="doc", file="web/README.md")]
    found, broad = find(index(chunks), "Explain the architecture")
    assert broad and [c["name"] for c in found[:2]] == ["Readme", "startScheduler"]
    assert "Learn More" not in [c["name"] for c in found]


def test_the_steps_around_a_match_come_along(make, index):
    from retrieval import find

    body = "one\ntwo\nthree\nfour"
    chunks = [make("checkSite", f"probe website\n{body}", id="a", after=["b"], before=["c"]), make("openIncident", body, id="b", file="lib/b.js"),
              make("everyMinute", body, id="c", file="lib/c.js"), make("unrelated", body, id="d", file="lib/d.js")]
    names = [c["name"] for c in find(index(chunks), "How is a website probed?")[0]]
    assert names[0] == "checkSite" and {"openIncident", "everyMinute"} <= set(names) and "unrelated" not in names


def test_a_vague_question_gets_the_most_used_code(make, index):
    chunks = [make("rare", "x"), make("central", "y", start=9, calledBy=["a", "b", "c"])]
    assert search(index(chunks), "What is this?")[0]["name"] == "central"


def test_meaning_finds_what_keywords_cannot(make, index):
    chunks = [make("alpha", "xyz"), make("beta", "qrs", start=9)]
    ix = index(chunks)
    question = np.zeros(embedder.EMBED_DIMS, dtype=np.float32)
    question[0] = 1
    ix.vectors[1][0] = 1
    for c in chunks:
        c["embedded"] = True
    assert search(ix, "totally unrelated wording", question)[0]["name"] == "beta"
