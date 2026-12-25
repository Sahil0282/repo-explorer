"""Prepares the ready-made repos, so they open with full search at once.

    cd service && .venv/bin/python prebuild.py

Saves the vectors of each repo's pieces to prebuilt_vectors.npz. Vectors are
matched by content, so when a repo moves on, only changed pieces cost quota.
Run it again now and then to catch up.
"""
import json
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from google.genai import errors

import embedder
from store import _wanted, embed_text

HERE = Path(__file__).parent
SCRIPT = HERE.parent / "backend/scripts/read-repo.js"
# Keep in step with READY_REPOS in frontend/src/lib/repo.js.
REPOS = ["expressjs/express", "psf/requests", "."]  # "." is this project itself


def known_vectors() -> dict:
    known = dict(embedder._prebuilt())
    cache = HERE / "evals/.cache/vectors.npz"
    if cache.exists():
        data = np.load(cache)
        known |= dict(zip(data["hashes"].tolist(), data["vectors"]))
    return known


def save(vectors: dict):
    keys = sorted(vectors)
    np.savez_compressed(embedder.PREBUILT, hashes=np.array(keys), vectors=np.array([vectors[k] for k in keys]).astype(np.float16))


def main():
    known, keep = known_vectors(), {}
    for repo in REPOS:
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder) / "repo.json"
            subprocess.run(["node", SCRIPT, repo, "HEAD", out], check=True)
            chunks = json.loads(out.read_text())["chunks"]
        texts = {embedder.text_hash(t): t for t in (embed_text(chunks[i]) for i in _wanted(chunks))}
        keep |= {h: known[h] for h in texts if h in known}
        missing = [h for h in texts if h not in known]
        print(f"  {len(texts)} pieces, {len(missing)} new")
        try:
            for start, batch in embedder.embed_documents([texts[h] for h in missing]) if missing else []:
                keep |= dict(zip(missing[start:start + len(batch)], batch))
                save(keep)
        except errors.APIError as error:
            left = sum(1 for h in missing if h not in keep)
            raise SystemExit(f"Stopped with {left} pieces left: {str(error)[:90]}\nWhat was done is saved. Run it again when the quota resets.") from error
    save(keep)
    print(f"Saved {len(keep)} vectors, {embedder.PREBUILT.stat().st_size / 1024:.0f} KB")


if __name__ == "__main__":
    main()
