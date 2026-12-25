"""Stores each repo's pieces and their vectors in ChromaDB.

Indexing has two stages, so a repo opens in seconds instead of minutes:
  1. Every piece is saved, which makes keyword search work straight away.
  2. Vectors are added in the background and improve search as they arrive.

A new index is built next to the old one and replaces it once searchable, so a
failed build never leaves a repo without an index. Vectors of unchanged pieces
are carried over, so an update only costs quota for what changed.
"""
import hashlib
import json
import threading
import time
from collections import OrderedDict

import chromadb
import numpy as np

import embedder
from keywords import KeywordIndex
from settings import EMBED_BUDGET, EMBED_DIMS, STORE_PATH

SCHEMA = 3
EMBEDDED_KINDS = ("function", "class", "module", "doc", "config")

_client = None
_lock = threading.RLock()
_loaded: OrderedDict[str, "RepoIndex"] = OrderedDict()
_progress: dict[str, dict] = {}


def client():
    global _client
    with _lock:
        if _client is None:
            _client = chromadb.PersistentClient(path=STORE_PATH)
        return _client


def embed_text(chunk: dict) -> str:
    # No line numbers: code that only moved keeps its vector.
    return "\n".join(filter(None, [f"{chunk['kind']} {chunk['name']}", f"File: {chunk['file']}", chunk["doc"], chunk["code"]]))


class RepoIndex:
    """One repo held in memory for searching."""

    def __init__(self, repo: str, commit: str, overview: str, chunks: list[dict], vectors: np.ndarray, reader: int = 1):
        self.repo, self.commit, self.overview, self.reader = repo, commit, overview, reader
        self.chunks, self.vectors = chunks, vectors
        self.main = [i for i, c in enumerate(chunks) if c["kind"] not in ("test", "example")]
        self.extra = [i for i, c in enumerate(chunks) if c["kind"] in ("test", "example")]
        self.main_words = KeywordIndex([chunks[i] for i in self.main])
        self.extra_words = KeywordIndex([chunks[i] for i in self.extra])
        self.by_id = {c["id"]: i for i, c in enumerate(chunks)}


def _prefix(repo: str) -> str:
    return f"repo-{hashlib.sha1(repo.encode()).hexdigest()[:16]}-"


def _collection_name(repo: str, commit: str, reader: int) -> str:
    # `reader` goes up when the backend learns to read more out of the same code.
    return f"{_prefix(repo)}{commit[:12]}-v{SCHEMA}-r{reader}"


def _find(repo: str):
    """The newest usable collection for a repo, or None."""
    prefix = _prefix(repo)
    usable = []
    for c in client().list_collections():
        if c.name.startswith(prefix) and (c.metadata or {}).get("schema") == SCHEMA and c.metadata.get("complete"):
            usable.append(c)
    return max(usable, key=lambda c: c.metadata["built"], default=None)


def _to_metadata(chunk: dict, content_hash: str, embedded: bool, order: int) -> dict:
    return {
        "order": order, "kind": chunk["kind"], "file": chunk["file"], "name": chunk["name"],
        "start": chunk["startLine"], "end": chunk["endLine"], "segments": json.dumps(chunk["segments"]),
        "doc": chunk["doc"], "calls": json.dumps(chunk.get("calls", [])), "called_by": json.dumps(chunk.get("calledBy", [])),
        "before": json.dumps(chunk.get("before", [])), "after": json.dumps(chunk.get("after", [])),
        "landmark": bool(chunk.get("landmark")), "pinned": bool(chunk.get("pinned")), "hash": content_hash, "embedded": embedded,
    }


def load(repo: str) -> RepoIndex | None:
    with _lock:
        if repo in _loaded:
            _loaded.move_to_end(repo)
            return _loaded[repo]
        collection = _find(repo)
        if collection is None:
            return None
        rows = collection.get(include=["documents", "metadatas", "embeddings"])
        order = sorted(range(len(rows["ids"])), key=lambda i: rows["metadatas"][i]["order"])
        chunks = []
        for i in order:
            m = rows["metadatas"][i]
            chunks.append({
                "id": rows["ids"][i], "kind": m["kind"], "file": m["file"], "name": m["name"],
                "startLine": m["start"], "endLine": m["end"], "segments": json.loads(m["segments"]),
                "doc": m["doc"], "calls": json.loads(m["calls"]), "calledBy": json.loads(m["called_by"]),
                "before": json.loads(m.get("before", "[]")), "after": json.loads(m.get("after", "[]")),
                "landmark": m.get("landmark", False), "pinned": m["pinned"], "hash": m["hash"], "embedded": m["embedded"], "code": rows["documents"][i],
            })
        vectors = np.array([rows["embeddings"][i] for i in order], dtype=np.float32)
        index = RepoIndex(repo, collection.metadata["commit"], collection.metadata.get("overview", ""), chunks, vectors, collection.metadata.get("reader", 1))
        _loaded[repo] = index
        while len(_loaded) > 3:
            _loaded.popitem(last=False)
        return index


def status(repo: str) -> dict:
    """building -> searchable (vectors still arriving) -> ready. Or none, failed.

    `working` is False when vectors are missing and none are being made, which
    is what a used-up quota looks like."""
    if repo in _progress:
        return {**_progress[repo], "working": _progress[repo]["status"] != "failed"}
    index = load(repo)
    if index is None:
        return {"status": "none", "embedded": 0, "total": 0, "commit": None, "working": False}
    return {**_describe(index), "working": False}


def _wanted(chunks: list[dict]) -> list[int]:
    """Which pieces deserve a vector, most useful first."""
    rank = {"class": 0, "function": 0, "module": 1, "doc": 1, "config": 2}
    able = [i for i, c in enumerate(chunks) if c["kind"] in EMBEDDED_KINDS]
    able.sort(key=lambda i: (not chunks[i].get("pinned"), rank[chunks[i]["kind"]], -len(chunks[i].get("calledBy", [])), i))
    return able[:EMBED_BUDGET]


def _describe(index: RepoIndex) -> dict:
    wanted = _wanted(index.chunks)
    done = sum(1 for i in wanted if index.chunks[i]["embedded"])
    return {"status": "ready" if done >= len(wanted) else "searchable", "embedded": done, "total": len(wanted), "commit": index.commit}


def coverage(index: RepoIndex) -> float:
    """How much of the code can be found by meaning, from 0 to 1."""
    able = [c["embedded"] for c in index.chunks if c["kind"] in EMBEDDED_KINDS]
    return sum(able) / len(able) if able else 0.0


def is_current(repo: str, commit: str, reader: int = 1) -> bool:
    """True when this commit is indexed, or being indexed right now."""
    running = _progress.get(repo)
    if running and running["status"] != "failed":
        return running["commit"] == commit
    now = status(repo)
    # "searchable" with nothing running means the quota ran out: carry on then.
    return now["status"] == "ready" and now["commit"] == commit and load(repo).reader == reader


def announce(repo: str, commit: str) -> None:
    """Marks a build as running before the background task gets its turn."""
    _progress[repo] = {"status": "building", "embedded": 0, "total": 0, "commit": commit}


def build(repo: str, commit: str, overview: str, chunks: list[dict], reader: int = 1) -> None:
    """Runs in the background. See the note at the top of this file."""
    announce(repo, commit)
    try:
        index = _save_searchable(repo, commit, overview, chunks, reader)
        _progress[repo] = _describe(index)
        _add_vectors(repo, index)
        _progress.pop(repo, None)
    except Exception as error:  # noqa: BLE001 - reported through status()
        print(f"Indexing {repo} stopped: {error}")
        # Out of quota halfway through still leaves a repo you can search.
        index = load(repo)
        if index is not None and index.commit == commit:
            _progress.pop(repo, None)
        else:
            _progress[repo] = {"status": "failed", "embedded": 0, "total": 0, "commit": commit}


def _save_searchable(repo, commit, overview, chunks, reader) -> RepoIndex:
    previous = load(repo)
    known = {}
    if previous is not None:
        known = {c["hash"]: previous.vectors[i] for i, c in enumerate(previous.chunks) if c["embedded"]}

    chunks = list({c["id"]: c for c in chunks}.values())
    vectors = np.zeros((len(chunks), EMBED_DIMS), dtype=np.float32)
    for i, chunk in enumerate(chunks):
        chunk["hash"] = embedder.text_hash(embed_text(chunk))
        vector = known.get(chunk["hash"])
        if vector is None:
            vector = embedder.prebuilt_vector(chunk["hash"])
        chunk["embedded"] = vector is not None and chunk["kind"] in EMBEDDED_KINDS
        if chunk["embedded"]:
            vectors[i] = vector

    name = _collection_name(repo, commit, reader)
    with _lock:
        try:
            client().delete_collection(name)
        except Exception:  # noqa: BLE001 - there was none
            pass
        meta = {"schema": SCHEMA, "repo": repo, "commit": commit, "reader": reader, "overview": overview, "built": time.time(), "complete": False}
        collection = client().create_collection(name, metadata=meta, embedding_function=None)
        for start in range(0, len(chunks), 500):
            part = chunks[start:start + 500]
            collection.add(
                ids=[c["id"] for c in part],
                documents=[c["code"] or " " for c in part],
                embeddings=vectors[start:start + 500],
                metadatas=[_to_metadata(c, c["hash"], c["embedded"], start + n) for n, c in enumerate(part)],
            )
        collection.modify(metadata={**meta, "complete": True})
        # The new index works, so older ones for this repo can go.
        prefix = _prefix(repo)
        for old in client().list_collections():
            if old.name.startswith(prefix) and old.name != name:
                client().delete_collection(old.name)
        _loaded.pop(repo, None)
    return load(repo)


def _add_vectors(repo: str, index: RepoIndex) -> None:
    todo = [i for i in _wanted(index.chunks) if not index.chunks[i]["embedded"]]
    if not todo:
        return
    collection = client().get_collection(_collection_name(repo, index.commit, index.reader))
    texts = [embed_text(index.chunks[i]) for i in todo]
    for start, vectors in embedder.embed_documents(texts):
        rows = todo[start:start + len(vectors)]
        for row, vector in zip(rows, vectors):
            index.vectors[row] = vector
            index.chunks[row]["embedded"] = True
        collection.update(
            ids=[index.chunks[r]["id"] for r in rows],
            embeddings=vectors,
            metadatas=[_to_metadata(index.chunks[r], index.chunks[r]["hash"], True, r) for r in rows],
        )
        _progress[repo] = _describe(index)


def forget(repo: str) -> None:
    with _lock:
        _loaded.pop(repo, None)
        _progress.pop(repo, None)
        prefix = _prefix(repo)
        for c in client().list_collections():
            if c.name.startswith(prefix):
                client().delete_collection(c.name)
