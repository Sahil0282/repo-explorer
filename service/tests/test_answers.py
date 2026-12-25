import json
import ssl
import time

import httpx
import pytest
from fastapi.testclient import TestClient
from google.genai import errors

import llm
import main
import store

EXTRAS = {"steps": [{"id": "a", "title": "Start", "kind": "user_action"}, {"id": "b", "title": "Listen", "detail": "It waits.", "kind": "nonsense", "source": 1, "lines": "2-3"}],
          "links": [{"from": "a", "to": "b", "label": "calls"}, {"from": "a", "to": "ghost"}, {"from": "b", "to": "b"}],
          "next": {"system": "How do its main parts fit together?", "deeper": "x", "elsewhere": 5}}


def collect(parts):
    events = list(llm.split_stream(iter(parts)))
    return "".join(t for k, t in events if k == "text"), next(t for k, t in events if k == "data")


@pytest.mark.parametrize("size", [1, 2, 3, 5, 7, 100])
def test_the_mark_never_reaches_the_reader(size):
    whole = f"It starts here [1:2].\n\nThen < 5 things << happen.\n\n{llm.MARK}\n{json.dumps(EXTRAS)}"
    text, data = collect([whole[i:i + size] for i in range(0, len(whole), size)])
    assert text == "It starts here [1:2].\n\nThen < 5 things << happen."
    assert json.loads(data) == EXTRAS


@pytest.mark.parametrize("size", [1, 3, 4, 11, 500])
@pytest.mark.parametrize("start", ["", "```json\n", "```\n", "```json\n  "])
def test_data_without_the_mark_never_reaches_the_reader(size, start):
    whole = f"It checks `a {{b}}` first.\n\n{start}{json.dumps(EXTRAS)}"
    text, data = collect([whole[i:i + size] for i in range(0, len(whole), size)])
    assert text == "It checks `a {b}` first."
    assert len(llm.read_extras(data, [])["flow"]["nodes"]) == 2


@pytest.mark.parametrize("size", [1, 5, 500])
def test_ordinary_code_in_an_answer_is_kept(size):
    whole = "Set it like this:\n\n```json\n{ \"scripts\": { \"start\": \"x\" } }\n```\n\nThen run `npm start`."
    assert collect([whole[i:i + size] for i in range(0, len(whole), size)])[0].replace("\n", "") == whole.replace("\n", "")


def test_questions_are_mixed_plain_and_new():
    offered = {"next": {"system": "How does `x` work?", "deeper": "What if the check is slow?", "elsewhere": "How does runCheck() handle errors?", "change": "What would it take to add teams?"}}
    questions = llm.read_extras(json.dumps(offered), [], ("What does this repo do?",))["next"]
    assert [q["about"] for q in questions] == ["deeper", "system", "change"], "names a newcomer can't know are dropped"
    assert questions[1]["question"] in llm.ZOOM_OUT, "there is always one about the whole system"
    narrow = {"next": {"system": "How are uptime numbers rounded?", "deeper": "What else does runCheck do?"}}
    after_reading = llm.read_extras(json.dumps(narrow), [], (), "First `runCheck` looks at the site.")["next"]
    assert after_reading[0]["question"] == "What else does runCheck do?" and after_reading[1]["question"] in llm.ZOOM_OUT, "a detail is no view of the system"
    again = llm.read_extras(json.dumps(offered), [], (*llm.ZOOM_OUT[:3], "What if the check is slow?"))["next"]
    assert [q["question"] for q in again] == [llm.ZOOM_OUT[3], "What would it take to add teams?"], "nothing already asked"
    kept = llm.read_extras(json.dumps({"next": {"system": "How do the page and the background checker communicate?"}}), [])["next"]
    assert kept[0]["question"].startswith("How do the page"), "a real question about several parts is better than a stock one"
    offers = {llm.read_extras("{}", [], ("x" * n,))["next"][0]["question"] for n in range(4)}
    assert len(offers) == len(llm.ZOOM_OUT), "they take turns"


def test_an_answer_without_the_mark_is_still_shown():
    assert collect(["Just ", "text."]) == ("Just text.", "")


def test_extras_drop_what_does_not_exist(make):
    source = make("app.listen", "a\nb\nc", start=1)
    extras = llm.read_extras(json.dumps(EXTRAS), [source])
    assert extras["flow"]["nodes"][1] == {"id": "b", "label": "Listen", "type": "function", "detail": "It waits.", "file": "lib/a.js", "functionName": "app.listen", "startLine": 2, "endLine": 3}
    assert extras["flow"]["edges"] == [{"source": "a", "target": "b", "label": "calls"}]
    assert extras["next"] == [{"about": "system", "question": "How do its main parts fit together?"}]
    for bad in ("", "{oops", "[]", '{"steps": 5}', '{"steps": [1, null], "links": ["x"], "next": null}', '{"next": ["old shape"]}'):
        assert llm.read_extras(bad, [source])["flow"]["nodes"] == []


def test_citation_marks_stay_out_of_the_flow_and_questions():
    data = {"steps": [{"id": "a", "title": "Read settings [1:2]", "detail": "It gets `app.get('x')` [1:239-241]."}, {"id": "b", "title": "Save", "detail": "Takes list[0] and [2:4, 6]"}],
            "links": [{"from": "a", "to": "b", "label": "ok [1:3]"}], "next": {"deeper": "What happens if saving fails [1:9]?"}}
    extras = llm.read_extras(json.dumps(data), [])
    assert [n["label"] for n in extras["flow"]["nodes"]] == ["Read settings", "Save"]
    assert extras["flow"]["nodes"][0]["detail"] == "It gets `app.get('x')`."
    assert extras["flow"]["edges"][0]["label"] == "ok"
    assert extras["next"][0]["question"] == "What happens if saving fails?"


def test_lines_outside_the_source_fall_back_to_all_of_it(make):
    source = make("f", "a\nb\nc", start=10)
    assert llm.clamp("11", source) == (11, 11)
    for lines in ("99", "12-11", "1-50", "", "abc"):
        assert llm.clamp(lines, source) == (10, 12)


def test_the_prompt_numbers_lines_across_gaps(make):
    chunk = make("top", "one\ntwo\nnine", segments=[[1, 2], [9, 9]], endLine=9)
    prompt = llm.build_prompt("Why?", [chunk], "Repo: a/b", [])
    assert "    2 two" in prompt and "    9 nine" in prompt and "..." in prompt


def fake_error(code):
    return errors.APIError(code, {"error": {"code": code, "message": "no", "status": "X"}})


def test_the_backup_model_takes_over(monkeypatch):
    tried = []

    def call(model, options):
        tried.append(model)
        if len(tried) == 1:
            raise fake_error(429)
        yield "fine"

    assert list(llm._attempts(call, 10)) == ["fine"]
    assert tried == [llm.ANSWER_MODEL, llm.BACKUP_MODEL]


def test_a_short_overload_is_waited_out(monkeypatch):
    monkeypatch.setattr(llm, "PAUSE", 0)
    outcomes = iter([503, 503, None])

    def call(model, options):
        code = next(outcomes)
        if code:
            raise fake_error(code)
        yield "back"

    assert list(llm._attempts(call, 10)) == ["back"]


def test_a_dropped_connection_is_tried_again(monkeypatch):
    monkeypatch.setattr(llm, "PAUSE", 0)
    outcomes = iter([ssl.SSLEOFError("EOF occurred in violation of protocol"), httpx.ConnectError("no"), None])

    def call(model, options):
        error = next(outcomes)
        if error:
            raise error
        yield "back"

    assert list(llm._attempts(call, 10)) == ["back"]


def test_a_timeout_from_any_layer_is_understood(monkeypatch):
    monkeypatch.setattr(llm, "PAUSE", 0)

    class ReadTimeout(Exception):  # httpcore's, which httpx didn't wrap
        pass

    assert llm._timed_out(ReadTimeout()) and llm._timed_out(TimeoutError()) and llm._timed_out(httpx.ReadTimeout("x"))
    outcomes = iter([ReadTimeout("The read operation timed out"), None])

    def call(model, options):
        error = next(outcomes)
        if error:
            raise error
        yield "backup"

    assert list(llm._attempts(call, 10)) == ["backup"]


def test_a_step_told_from_the_docs_points_at_the_code(make):
    docs = make("How it works", "The scheduler claims due monitors", kind="doc", file="README.md")
    code = [make("render", "draw a page"), make("createScheduler", "claim due monitors\nlease timer", file="worker.js", start=5)]
    step = {"id": "a", "title": "Claim due monitors", "source": 1, "lines": "1"}
    by_name = {**step, "id": "b", "title": "Draw it", "detail": "`render()` shows the page."}
    unknown = {**step, "id": "c", "title": "Send a letter by post", "detail": "It is put in an envelope."}
    files = [n.get("file") for n in llm.read_flow({"steps": [step, by_name, unknown]}, [docs, *code])["nodes"]]
    assert files == ["worker.js", "lib/a.js", None]


def test_a_model_that_just_failed_goes_second(monkeypatch):
    llm._resting.clear()
    tried = []

    def call(model, options):
        tried.append(model)
        if model == llm.ANSWER_MODEL and len(tried) == 1:
            raise TimeoutError("silence")
        yield "ok"

    list(llm._attempts(call, 10))
    list(llm._attempts(call, 10))
    assert tried == [llm.ANSWER_MODEL, llm.BACKUP_MODEL, llm.BACKUP_MODEL], "nobody waits for the same silence twice"
    llm._resting[llm.ANSWER_MODEL] = 0  # a minute later
    list(llm._attempts(call, 10))
    assert tried[-1] == llm.ANSWER_MODEL
    llm._resting.clear()


def told(call):
    return list(llm._race(call, 10))


def test_the_backup_answers_when_the_first_stays_silent(monkeypatch):
    monkeypatch.setattr(llm, "HEDGE", 0.05)
    began = time.monotonic()

    def call(model, options):
        if model == llm.ANSWER_MODEL:
            time.sleep(1.5)
        yield f"from {'main' if model == llm.ANSWER_MODEL else 'backup'}"
        yield "!"

    assert told(call) == ["from backup", "!"]
    assert time.monotonic() - began < 1, "nobody waits for the silent one"


def test_a_quick_first_model_never_wakes_the_second():
    tried = []

    def call(model, options):
        tried.append(model)
        yield "quick"

    assert told(call) == ["quick"] and tried == [llm.ANSWER_MODEL]


def test_the_race_survives_failures(monkeypatch):
    monkeypatch.setattr(llm, "PAUSE", 0)

    def breaks_off(model, options):
        yield "half"
        if model == llm.ANSWER_MODEL:
            raise fake_error(503)

    assert told(breaks_off) == ["half", llm.RESTART, "half"]

    tries = []

    def overloaded_once(model, options):
        tries.append(model)
        if len(tries) <= 2:
            raise fake_error(503)
        yield "back"

    llm._resting.clear()
    assert told(overloaded_once) == ["back"]

    def no_quota(model, options):
        raise fake_error(429)
        yield

    with pytest.raises(llm.AnswerError, match="free limit"):
        told(no_quota)

    def refused(model, options):
        raise fake_error(400)
        yield

    with pytest.raises(llm.AnswerError, match="refused"):
        told(refused)


def test_only_real_follow_ups_need_the_conversation():
    for q in ("What if that fails?", "And how is it stored?", "Why?", "How about the other one?", "Where does this happen in the code base?"):
        assert main.LEANS_ON_HISTORY.search(q), q
    for q in ("How are the user passwords stored in MongoDB?", "What happens when a citizen reports a pothole?"):
        assert not main.LEANS_ON_HISTORY.search(q), q


def test_a_missing_suggestion_comes_from_the_introduction(make, index):
    ix = index([make("a")])
    main._intros[(ix.repo, ix.commit, ix.reader)] = {"questions": ["Whole one?", "Whole two?", "How are reports made?", "How are alerts sent?"]}
    offered = [{"about": "deeper", "question": "What if it fails?"}, {"about": "system", "question": "How do the parts work together?"}]
    assert [o["question"] for o in main.more_to_ask(offered, ix, {"how are reports made?"})] == ["What if it fails?", "How are alerts sent?", "How do the parts work together?"]
    main._intros.clear()
    assert main.more_to_ask(offered, ix, set()) == offered


def test_a_silent_model_is_given_up_on():
    def call(model, options):
        raise httpx.ReadTimeout("silence")
        yield

    with pytest.raises(llm.AnswerError) as caught:
        list(llm._attempts(call, 10))
    assert caught.value.code == "busy"


def test_the_first_failure_is_the_one_reported():
    failures = iter([429, 404])

    def call(model, options):
        raise fake_error(next(failures))
        yield

    with pytest.raises(llm.AnswerError, match="free limit"):
        list(llm._attempts(call, 10))


def test_an_answer_that_breaks_off_is_started_again(make, shelf, monkeypatch):
    tried = []

    def call(model, options):
        tried.append(model)
        yield "Half an ans"
        if len(tried) == 1:
            raise fake_error(503)
        yield "wer [1:1]."

    store.build("a_b", "1" * 40, "", [make("app.listen", "a")])
    monkeypatch.setattr(main.embedder, "embed_question", lambda _: None)
    monkeypatch.setattr(llm, "stream_text", lambda prompt: llm._attempts(call, 10))
    monkeypatch.setattr(llm, "draw_flow", lambda *_: {"nodes": [], "edges": []})
    main._answers.clear()
    events = ask(TestClient(main.app))
    assert "restart" in [e["type"] for e in events]
    after = events[[e["type"] for e in events].index("restart"):]
    assert "".join(e.get("text", "") for e in after) == "Half an answer [1:1]."
    # What is remembered for next time is the whole answer, without the false start.
    again = ask(TestClient(main.app))
    assert [e["type"] for e in again] == ["sources", "text", "done"] and again[1]["text"] == "Half an answer [1:1]."


def ask(client, **body):
    res = client.post("/ask", json={"repo_name": "a_b", "question": "Why?", **body})
    return [json.loads(line) for line in res.text.splitlines()]


def test_asking_streams_sources_then_text_then_the_end(make, shelf, monkeypatch):
    store.build("a_b", "1" * 40, "", [make("app.listen", "a\nb\nc")])
    monkeypatch.setattr(main.embedder, "embed_question", lambda _: None)
    calls = []
    monkeypatch.setattr(llm, "stream_text", lambda prompt: calls.append(prompt) or iter(["Because [1:2].", f"\n{llm.MARK}\n", json.dumps(EXTRAS)]))
    redrawn = {"nodes": [{"id": str(n), "label": "Do it", "type": "function"} for n in range(5)], "edges": []}
    monkeypatch.setattr(llm, "draw_flow", lambda *_: redrawn)
    main._answers.clear()
    client = TestClient(main.app)
    events = ask(client)
    assert events[-1]["flow"] == redrawn, "two steps explain nothing, so the AI draws it again"
    assert [e["type"] for e in events] == ["sources", "text", "done"]
    assert events[0]["sources"][0]["name"] == "app.listen" and events[2]["commit"] == "1" * 40
    ask(client)
    assert len(calls) == 1, "a repeated question is answered from memory"


def test_without_quota_for_the_question_the_ai_suggests_words(make, shelf, monkeypatch):
    store.build("a_b", "1" * 40, "", [make("app.listen", "server socket"), make("other", "x", start=9)])

    def broke(_):
        raise fake_error(429)

    monkeypatch.setattr(main.embedder, "embed_question", broke)
    monkeypatch.setattr(llm, "prepare", lambda q, h, o: {"question": q, "terms": ["socket"]})
    monkeypatch.setattr(llm, "stream_text", lambda prompt: iter(["Yes [1:1]."]))
    monkeypatch.setattr(llm, "draw_flow", lambda *_: {"nodes": [], "edges": []})
    main._answers.clear()
    assert ask(TestClient(main.app), question="How are visitors accepted?")[0]["sources"][0]["name"] == "app.listen"


def test_a_question_about_the_whole_repo_costs_no_extra_call(make, shelf, monkeypatch):
    store.build("a_b", "1" * 40, "", [make("start", "x", landmark=True)])

    def not_needed(*_):
        raise AssertionError("no words to guess")

    monkeypatch.setattr(main.embedder, "embed_question", lambda _: None)
    monkeypatch.setattr(llm, "prepare", not_needed)
    monkeypatch.setattr(llm, "stream_text", lambda prompt: iter(["It sells tea [1:1]."]))
    monkeypatch.setattr(llm, "draw_flow", lambda *_: {"nodes": [], "edges": []})
    main._answers.clear()
    store.load("a_b").chunks[0]["embedded"] = False
    assert ask(TestClient(main.app), question="What does this project do?")[-1]["type"] == "done"


def test_an_unknown_repo_says_so(shelf):
    assert ask(TestClient(main.app))[0]["code"] == "not_indexed"


def test_the_token_guards_everything_but_health(monkeypatch):
    monkeypatch.setattr(main, "SERVICE_TOKEN", "secret")
    client = TestClient(main.app)
    assert client.get("/health").status_code == 200
    assert client.get("/index-status/a_b").status_code == 401
    assert client.post("/ask", json={"repo_name": "a_b", "question": "x"}).status_code == 401
    assert client.delete("/index/a_b", headers={"X-Service-Token": "wrong"}).status_code == 401


def test_deleting_needs_a_token_to_be_set(monkeypatch):
    monkeypatch.setattr(main, "SERVICE_TOKEN", "")
    assert TestClient(main.app).delete("/index/a_b").status_code == 403
