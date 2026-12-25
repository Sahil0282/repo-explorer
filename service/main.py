"""The AI service: indexing, search and answers. Only the backend talks to it."""
import base64
import gzip
import hmac
import json
import re
import threading
from collections import OrderedDict

from fastapi import BackgroundTasks, Depends, FastAPI, Header, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

import embedder
import llm
import store
from retrieval import find, is_broad, tour
from settings import SERVICE_TOKEN

if not SERVICE_TOKEN:
    print("AI_SERVICE_TOKEN is not set, so anyone who can reach this service can use it. Set it before deploying.")


def check_token(x_service_token: str = Header(default="")):
    if SERVICE_TOKEN and not hmac.compare_digest(x_service_token, SERVICE_TOKEN):
        raise HTTPException(status_code=401, detail="Not allowed.")


app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
private = [Depends(check_token)]


class IndexRequest(BaseModel):
    repo_name: str = Field(max_length=200)
    commit: str = Field(min_length=7, max_length=64)
    reader: int = 1
    # gzip + base64. Raw source code in a request body looks like an attack to
    # the firewall in front of the host, which then blocks it.
    payload_b64: str


class Turn(BaseModel):
    question: str
    answer: str


class AskRequest(BaseModel):
    repo_name: str = Field(max_length=200)
    question: str = Field(min_length=1, max_length=2000)
    history: list[Turn] = []


class HistoryRequest(BaseModel):
    name: str
    file: str
    commits: list[dict]


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/index", dependencies=private)
def index_repo(request: IndexRequest, background: BackgroundTasks):
    if store.is_current(request.repo_name, request.commit, request.reader):
        return store.status(request.repo_name)
    try:
        payload = json.loads(gzip.decompress(base64.b64decode(request.payload_b64)))
        chunks, overview = payload["chunks"], payload["overview"]
    except Exception as error:
        raise HTTPException(status_code=400, detail="The repo data could not be read.") from error
    if not chunks:
        raise HTTPException(status_code=422, detail="There is no code here that can be read yet.")

    store.announce(request.repo_name, request.commit)
    background.add_task(store.build, request.repo_name, request.commit, overview, chunks, request.reader)
    return store.status(request.repo_name)


@app.get("/index-status/{repo_name}", dependencies=private)
def index_status(repo_name: str):
    return store.status(repo_name)


@app.delete("/index/{repo_name}", dependencies=private)
def delete_index(repo_name: str):
    if not SERVICE_TOKEN:
        raise HTTPException(status_code=403, detail="Set AI_SERVICE_TOKEN to allow this.")
    store.forget(repo_name)
    return {"status": "deleted"}


# Finished answers to stand-alone questions, so a repeat costs nothing.
_answers: OrderedDict[tuple, dict] = OrderedDict()


def _source(n: int, chunk: dict) -> dict:
    return {"n": n, **{k: chunk[k] for k in ("kind", "file", "name", "startLine", "endLine", "segments")}}


# One introduction per version of a repo. Kept in memory: it costs one AI call.
_intros: OrderedDict[tuple, dict] = OrderedDict()
_writing: dict[tuple, threading.Lock] = {}  # one lock per repo, so repos don't wait for each other


# "What if that fails?" only makes sense after the question before it. "How are
# passwords stored?" doesn't need it, so there is nothing to work out first.
LEANS_ON_HISTORY = re.compile(
    r"\b(it|its|that|this|these|those|they|them|their|there|same|also|instead|else|above|previous|one|ones|again|then)\b"
    r"|^\s*(and|but|so|or|why|what about|how about|what if|really|ok)\b|^\W*(\S+\s*){1,4}$", re.I)


def more_to_ask(offered: list[dict], index, asked: set[str]) -> list[dict]:
    """Fills a gap in the suggestions with a question from the introduction."""
    intro = _intros.get((index.repo, index.commit, index.reader))
    if intro is None or any(o["about"] == "elsewhere" for o in offered):
        return offered
    taken = asked | {o["question"].lower() for o in offered}
    spare = next((q for q in intro["questions"][2:] if q.lower() not in taken), None)
    return [*offered[:1], {"about": "elsewhere", "question": spare}, *offered[1:]] if spare else offered


def answer(request: AskRequest):
    """Yields what happens, one event at a time."""
    index = store.load(request.repo_name)
    if index is None:
        yield {"type": "error", "code": "not_indexed", "message": "This repo has to be read again before you can ask about it."}
        return

    question = request.question.strip()
    history = [t.model_dump() for t in request.history][-3:]
    for turn in history:
        turn["answer"] = turn["answer"][:1500]
    state = store.status(request.repo_name)
    ready = state["status"] == "ready"

    key = (request.repo_name, index.commit, ready, question.lower())
    if not history and key in _answers:
        _answers.move_to_end(key)
        yield from _answers[key]
        return

    # One extra AI call, only when it earns its keep: to work out what a
    # follow-up refers to, or to help keyword search where vectors are missing.
    # A question about the whole repo is answered from its key pieces, so there
    # are no words to guess.
    asked, terms, vector = question, [], None
    whole = is_broad(question)
    covered = store.coverage(index) > 0.8
    if (history and LEANS_ON_HISTORY.search(question)) or not (covered or whole):
        prepared = llm.prepare(question, history, index.overview)
        asked, terms = prepared["question"], prepared["terms"]
    if state["embedded"]:
        try:
            vector = embedder.embed_question(asked)
        except Exception as error:  # noqa: BLE001 - keywords still work
            print(f"Searching by keyword only: {str(error)[:120]}")
            if not (terms or whole):
                terms = llm.prepare(asked, [], index.overview)["terms"]

    # The rewritten question can lose the wording that shows it's a broad one.
    found, broad = find(index, asked, vector, terms, broad=whole)
    readme = next((c for c in index.chunks if c["pinned"]), None)
    if readme and readme not in found:
        found.append(readme)
    sources = [_source(n, c) for n, c in enumerate(found, 1)]
    events = [{"type": "sources", "sources": sources}]
    yield events[0]

    try:
        text = ""
        for kind, piece in llm.split_stream(llm.stream_text(llm.build_prompt(question, found, index.overview, history, broad))):
            if kind == "text":
                text += piece
                yield {"type": "text", "text": piece}
            elif kind == "restart":
                text = ""
                yield {"type": "restart"}
            elif not text.strip():
                raise llm.AnswerError("failed", "The AI model returned an empty answer. Ask again.")
            else:
                extras = llm.read_extras(piece, found, (question, *(t["question"] for t in history)), text)
                if len(extras["flow"]["nodes"]) < llm.ENOUGH_STEPS:
                    # The reader has the answer by now. Take a moment for the flow.
                    second = llm.draw_flow(asked, text, found, index.overview, broad)
                    if len(second["nodes"]) > len(extras["flow"]["nodes"]):
                        extras["flow"] = second
                extras["next"] = more_to_ask(extras["next"], index, {question.lower(), *(t["question"].lower() for t in history)})
                done = {"type": "done", "commit": index.commit, **extras}
                yield done
                events += [{"type": "text", "text": text}, done]
    except llm.AnswerError as error:
        yield {"type": "error", "code": error.code, "message": error.message}
        return
    except Exception as error:  # noqa: BLE001 - the reader needs an ending either way
        print(f"Answer failed: {error}")
        yield {"type": "error", "code": "failed", "message": "Something broke while writing the answer. Ask again."}
        return

    if not history:
        _answers[key] = events
        while len(_answers) > 200:
            _answers.popitem(last=False)


@app.post("/ask", dependencies=private)
def ask(request: AskRequest):
    lines = (json.dumps(event, ensure_ascii=False) + "\n" for event in answer(request))
    return StreamingResponse(lines, media_type="application/x-ndjson", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@app.get("/intro/{repo_name}", dependencies=private)
def intro(repo_name: str):
    index = store.load(repo_name)
    if index is None:
        raise HTTPException(status_code=404, detail="This repo has to be read first.")
    key = (repo_name, index.commit, index.reader)
    with _writing.setdefault(key, threading.Lock()):  # two visitors at once still make one call
        if key not in _intros:
            try:
                _intros[key] = llm.introduce(tour(index, ""), index.overview)
            except llm.AnswerError as error:
                raise HTTPException(status_code=503, detail=error.message) from error
            while len(_intros) > 100:
                _intros.popitem(last=False)
        _writing.pop(key, None)
        return _intros[key]


@app.post("/history-summary", dependencies=private)
def history_summary(request: HistoryRequest):
    if not request.commits:
        return {"summary": ""}
    try:
        return {"summary": llm.summarize_history(request.name, request.file, request.commits)}
    except llm.AnswerError as error:
        raise HTTPException(status_code=429 if error.code == "busy" else 502, detail=error.message) from error
