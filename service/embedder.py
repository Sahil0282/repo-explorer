"""Turns text into vectors with Gemini's embedding API.

A hosted model rather than a local one: sentence-transformers needs torch in
memory, which a 512 MB free host cannot hold.
"""
import hashlib
import threading
import time
from functools import lru_cache
from pathlib import Path

import numpy as np
from google import genai
from google.genai import errors, types

from settings import EMBED_DIMS, EMBED_MODEL, GEMINI_API_KEY

MAX_CHARS = 6000
# The free tier counts every text in a batch as one of its 100 a minute.
BATCH = 90
QUOTA_WAIT_SECONDS = 62
MAX_RETRIES = 4

# Vectors for the ready-made repos, shipped with the code (see prebuild.py).
PREBUILT = Path(__file__).parent / "prebuilt_vectors.npz"


_client = None
_client_lock = threading.Lock()


def client() -> genai.Client:
    """One client for everyone. The lock matters: when two first requests each
    made their own, the one thrown away closed in the middle of a call."""
    global _client
    with _client_lock:
        if _client is None:
            _client = genai.Client(api_key=GEMINI_API_KEY)
        return _client


def text_hash(text: str) -> str:
    return hashlib.sha1(f"{EMBED_MODEL}:{EMBED_DIMS}:{text}".encode()).hexdigest()[:20]


@lru_cache(maxsize=1)
def _prebuilt() -> dict:
    if not PREBUILT.exists():
        return {}
    data = np.load(PREBUILT, allow_pickle=False)
    return dict(zip(data["hashes"].tolist(), data["vectors"].astype(np.float32)))


def prebuilt_vector(content_hash: str):
    return _prebuilt().get(content_hash)


def _embed(texts: list[str], task: str) -> np.ndarray:
    result = client().models.embed_content(
        model=EMBED_MODEL,
        contents=[t[:MAX_CHARS] for t in texts],
        config=types.EmbedContentConfig(
            task_type=task, output_dimensionality=EMBED_DIMS,
            # A question can fall back to keywords, so it doesn't wait long.
            http_options=types.HttpOptions(timeout=10_000 if task == "RETRIEVAL_QUERY" else 60_000),
        ),
    )
    vectors = np.array([e.values for e in result.embeddings], dtype=np.float32)
    # Shortened vectors come back unnormalised.
    return vectors / np.clip(np.linalg.norm(vectors, axis=1, keepdims=True), 1e-9, None)


@lru_cache(maxsize=512)
def embed_question(text: str) -> np.ndarray:
    return _embed([text], "RETRIEVAL_QUERY")[0]


def embed_documents(texts: list[str]):
    """Yields (start index, vectors) batch by batch, waiting out the quota."""
    for start in range(0, len(texts), BATCH):
        batch = texts[start:start + BATCH]
        for attempt in range(MAX_RETRIES):
            try:
                yield start, _embed(batch, "RETRIEVAL_DOCUMENT")
                break
            except errors.APIError as error:
                daily = "PerDay" in str(error)
                if error.code != 429 or daily or attempt == MAX_RETRIES - 1:
                    raise
                print(f"Embedding quota reached, waiting {QUOTA_WAIT_SECONDS}s")
                time.sleep(QUOTA_WAIT_SECONDS)
