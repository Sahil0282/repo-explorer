"""Scores search on real questions about real repos.

    cd service && .venv/bin/python evals/run.py            # keywords only, free
    cd service && .venv/bin/python evals/run.py --terms    # a new repo, first minutes
    cd service && .venv/bin/python evals/run.py --vectors  # once the index is complete

Repos are read at a fixed commit, so the score only moves when the code does.
Vectors are cached in evals/.cache, so only the first run uses Gemini quota.
"""
import argparse
import json
import subprocess
import sys
import time
from pathlib import Path

import numpy as np

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE.parent))

import embedder  # noqa: E402
import llm  # noqa: E402
from retrieval import search  # noqa: E402
from store import EMBEDDED_KINDS, RepoIndex, embed_text  # noqa: E402

CACHE = HERE / ".cache"


def read(repo: str, commit: str) -> dict:
    out = CACHE / f"{repo.replace('/', '_')}@{commit}.json"
    if not out.exists():
        CACHE.mkdir(exist_ok=True)
        subprocess.run(["node", HERE.parent.parent / "backend/scripts/read-repo.js", repo, full_sha(repo, commit), out], check=True)
    return json.loads(out.read_text())


def full_sha(repo, commit):
    pinned = json.loads((HERE / "commits.json").read_text())
    return pinned[f"{repo}@{commit}"]


def vectors_for(texts, embed):
    """Cached by content. `embed` turns the missing ones into vectors."""
    path = CACHE / "vectors.npz"
    known = {}
    if path.exists():
        data = np.load(path)
        known = dict(zip(data["hashes"].tolist(), data["vectors"]))
    keys = [embedder.text_hash(t) for t in texts]
    missing = [i for i, k in enumerate(keys) if k not in known]
    for start, batch in embed([texts[i] for i in missing]) if missing else []:
        for i, vector in zip(missing[start:start + len(batch)], batch):
            known[keys[i]] = vector
        np.savez(path, hashes=np.array(list(known)), vectors=np.array(list(known.values())))
    return [known[k] for k in keys]


def questions_as_documents(texts):
    for i in range(0, len(texts), embedder.BATCH):
        yield i, embedder._embed(texts[i:i + embedder.BATCH], "RETRIEVAL_QUERY")


def terms_for(question, overview):
    """The words the AI expects in the code, cached like the vectors."""
    path = CACHE / "terms.json"
    known = json.loads(path.read_text()) if path.exists() else {}
    for _ in range(4):
        if known.get(question):
            break
        time.sleep(4.2)  # the free tier allows 15 calls a minute
        known[question] = llm.prepare(question, [], overview)["terms"]
        path.write_text(json.dumps(known))
    return known[question]


def score(repo_set, use_vectors, limit, weights=None, verbose=False, use_terms=False):
    data = read(repo_set["repo"], repo_set["commit"])
    chunks = data["chunks"]
    vectors = np.zeros((len(chunks), embedder.EMBED_DIMS), dtype=np.float32)
    asked = [None] * len(repo_set["questions"])
    for c in chunks:
        c["embedded"] = False
    if use_vectors:
        rows = [i for i, c in enumerate(chunks) if c["kind"] in EMBEDDED_KINDS]
        for i, v in zip(rows, vectors_for([embed_text(chunks[i]) for i in rows], embedder.embed_documents)):
            vectors[i], chunks[i]["embedded"] = v, True
        asked = vectors_for([q for q, _ in repo_set["questions"]], questions_as_documents)

    index = RepoIndex(repo_set["repo"], repo_set["commit"], "", chunks, vectors)
    names = {f"{c['file']}::{c['name']}" for c in chunks}
    hits = {5: 0, 10: 0}
    reciprocal = 0.0
    for (question, answers), vector in zip(repo_set["questions"], asked):
        if not any(a in names for a in answers):
            raise SystemExit(f"No such piece: {answers}")
        terms = terms_for(question, data["overview"]) if use_terms else ()
        found = [f"{c['file']}::{c['name']}" for c in search(index, question, vector, limit, weights, terms)]
        place = next((n for n, name in enumerate(found, 1) if name in answers), None)
        if place:
            reciprocal += 1 / place
            for k in hits:
                hits[k] += place <= k
        if verbose and (place is None or place > 5):
            print(f"   {'miss' if place is None else f'#{place}'}: {question}\n        got {[f.split('::')[1] for f in found[:5]]}")
    return hits[5], hits[10], reciprocal, len(repo_set["questions"])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--vectors", action="store_true")
    parser.add_argument("--terms", action="store_true")
    parser.add_argument("--repo")
    parser.add_argument("--split", choices=["tune", "held-out"])
    parser.add_argument("--verbose", action="store_true")
    args = parser.parse_args()

    repos = json.loads((HERE / "questions.json").read_text())["repos"]
    totals = {}
    print(f"{'repo':28}{'split':10}{'top 5':>10}{'top 10':>10}{'MRR':>8}")
    for repo_set in repos:
        if (args.split and repo_set["split"] != args.split) or (args.repo and repo_set["repo"] != args.repo):
            continue
        five, ten, reciprocal, n = score(repo_set, args.vectors, 10, verbose=args.verbose, use_terms=args.terms)
        print(f"{repo_set['repo']:28}{repo_set['split']:10}{f'{five}/{n}':>10}{f'{ten}/{n}':>10}{reciprocal / n:8.3f}")
        t = totals.setdefault(repo_set["split"], [0, 0, 0.0, 0])
        for i, value in enumerate((five, ten, reciprocal, n)):
            t[i] += value
    for split, (five, ten, reciprocal, n) in totals.items():
        print(f"{'ALL':28}{split:10}{f'{five}/{n}':>10}{f'{ten}/{n}':>10}{reciprocal / n:8.3f}")


if __name__ == "__main__":
    main()
