import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).parent.parent))

import embedder  # noqa: E402
import store  # noqa: E402


def piece(name, code="", kind="function", file="lib/a.js", start=1, **extra):
    lines = code.count("\n") + 1
    base = {"id": f"{file}:{name}:{start}", "kind": kind, "file": file, "name": name, "doc": "", "code": code,
            "startLine": start, "endLine": start + lines - 1, "segments": [[start, start + lines - 1]],
            "calls": [], "calledBy": [], "before": [], "after": [], "landmark": False, "pinned": False, "embedded": False}
    return {**base, **extra}


@pytest.fixture(autouse=True)
def rested_models():
    import llm
    llm._resting.clear()
    yield
    llm._resting.clear()


@pytest.fixture
def make():
    return piece


@pytest.fixture
def index():
    def build(chunks):
        return store.RepoIndex("a_b", "c" * 12, "", chunks, np.zeros((len(chunks), embedder.EMBED_DIMS), dtype=np.float32))
    return build


@pytest.fixture
def shelf(tmp_path, monkeypatch):
    """A throwaway store, with vectors made locally instead of by Gemini."""
    monkeypatch.setattr(store, "STORE_PATH", str(tmp_path))
    monkeypatch.setattr(store, "_client", None)
    monkeypatch.setattr(embedder, "prebuilt_vector", lambda _: None)
    store._loaded.clear()
    store._progress.clear()
    asked = []

    def embed(texts):
        asked.append(len(texts))
        rng = np.random.default_rng(len(texts))
        yield 0, rng.normal(size=(len(texts), embedder.EMBED_DIMS)).astype(np.float32)

    monkeypatch.setattr(embedder, "embed_documents", embed)
    return asked
