"""Finds the pieces of a repo that answer a question.

Several rankings are merged: keywords, meaning (vectors), names mentioned in the
question, and words the AI expects in the code. Each catches what others miss.
"""
import re

import numpy as np

from store import RepoIndex

DEPTH = 30  # how far down each ranking counts
K = 10      # reciprocal rank fusion: smaller favours the top of each list
WEIGHTS = {"keywords": 1.0, "meaning": 1.5, "names": 1.6, "terms": 1.5}
PROSE = 0.8  # what a README or config match is worth next to code
CHORES = 0.4  # and a build workflow, which mentions "repo" and "test" a lot

_ABOUT_TESTS = re.compile(r"\b(tests?|tested|testing|specs?|coverage|mock(s|ed|ing)?|fixtures?)\b", re.I)
_ABOUT_EXAMPLES = re.compile(r"\b(examples?|demos?|samples?)\b", re.I)
_IDENTIFIER = re.compile(r"`([^`]+)`|\b([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+)|\b([a-z]+[A-Z]\w*|[A-Za-z]+_\w+|[A-Z][a-z]+[A-Z]\w*)\b|\b(\w+)\(\)")
_PLAIN = re.compile(r"\b[A-Za-z]{4,}\b")


def _last(name: str) -> str:
    return re.sub(r"\(.*$", "", name).split(".")[-1].lower()


def _named_in(question: str, chunks: list[dict]) -> list[int]:
    """Pieces whose name appears in the question, best match first."""
    mentioned = {next(filter(None, m)).strip("()").lower() for m in _IDENTIFIER.findall(question)}
    plain = {w.lower() for w in _PLAIN.findall(question)}
    scored = []
    for i, chunk in enumerate(chunks):
        name, last = chunk["name"].lower(), _last(chunk["name"])
        path = chunk["file"].lower()
        score = 0
        if name in mentioned:
            score = 4
        elif last in {m.split(".")[-1] for m in mentioned}:
            score = 3
        elif any(m == path or path.endswith("/" + m) for m in mentioned):
            score = 2 if chunk["kind"] in ("module", "class", "doc", "config") else 1.5
        elif chunk["kind"] in ("function", "class") and last in plain:
            score = 1
        if score:
            scored.append((-score, i))
    return [i for _, i in sorted(scored)][:DEPTH]


def _overlaps(a: dict, b: dict) -> bool:
    return a["file"] == b["file"] and a["startLine"] <= b["endLine"] and b["startLine"] <= a["endLine"] and a["kind"] != "module" != b["kind"]


def _copies(a: dict, b: dict) -> bool:
    """The same thing kept in two places, such as a .jsx file and its .tsx port."""
    if a["name"].rsplit(".", 1)[0] != b["name"].rsplit(".", 1)[0] or a["file"] == b["file"] or a["kind"] in PROSE_KINDS:
        return False
    one, two = set(_WORDS.findall(a["code"])), set(_WORDS.findall(b["code"]))
    return bool(one and two) and len(one & two) / len(one | two) > 0.55


_WORDS = re.compile(r"\w+")
PROSE_KINDS = ("doc", "config")

# Asking about the whole: no single piece answers it, so matching words is no use.
ABOUT_THE_WHOLE = re.compile(
    r"\b(architecture|overview|big picture|high[- ]level|main (parts|pieces|components|modules|features)|entire|whole|overall|end[- ]to[- ]end|"
    r"tech(nology)? stack|structured?|organi[sz]ed|fits? together|walk me through (the|this)|tour of)\b"
    r"|\b(what|who|why|how) (does|is|do|was|are) (this|the|it) ?(repo|repository|project|app|application|system|codebase|software|tool|product|code|for|do|work|built)?\s*(do|work|for|built|about|exist|solve)?\s*\??$"
    r"|\bnew (developer|contributor|engineer)\b|\b(read|start|look at) first\b"
    r"|\b(all|main) (of )?(the|its) (main )?(parts|pieces)\b|\bthrough the (whole )?(system|app)\b|\bbuilt this way\b"
    r"|\b(problem|purpose|point) (does|of) (this|the) (repo|repository|project|app|application|system|tool)\b"
    r"|\b(explain|describe|summari[sz]e) (me )?(this|the) (repo|repository|project|app|application|system|codebase|code)\b", re.I)
_ABOUT_SETUP = re.compile(r"\b(install|set ?up|run (it|this|locally)|deploy|configur|environment variables?|env|docker|readme|docs?|documentation|licen[cs]e|contribut)", re.I)


def search(index: RepoIndex, question: str, question_vector=None, limit: int = 10, weights=None, terms=()) -> list[dict]:
    """The pieces that match a question best, most relevant first."""
    weights = weights or WEIGHTS
    chunks, main = index.chunks, index.main
    totals: dict[int, float] = {}

    def count(ranking, weight):
        for place, i in enumerate(ranking[:DEPTH]):
            totals[i] = totals.get(i, 0) + weight / (K + place + 1)

    scores = index.main_words.scores(question)
    count([main[j] for j in np.argsort(-scores) if scores[j] > 0], weights["keywords"])

    if terms:
        guessed = index.main_words.scores(" ".join(terms))
        count([main[j] for j in np.argsort(-guessed) if guessed[j] > 0], weights["terms"])

    embedded = [i for i in main if chunks[i]["embedded"]]
    if question_vector is not None and embedded:
        similar = index.vectors[embedded] @ question_vector
        count([embedded[j] for j in np.argsort(-similar)], weights["meaning"])

    count([main[j] for j in _named_in(question, [chunks[i] for i in main])], weights["names"])

    # "What is this?" has no word worth searching for. Offer the code that the
    # rest of the repo leans on most.
    if not totals:
        count(sorted(main, key=lambda i: -len(chunks[i]["calledBy"]))[:limit], weights["keywords"])

    # Tests and examples only when asked for, or when there is nothing else.
    kinds = {k for k, about in (("test", _ABOUT_TESTS), ("example", _ABOUT_EXAMPLES)) if about.search(question)}
    if kinds or not totals:
        extra = index.extra_words.scores(question)
        rows = [index.extra[j] for j in np.argsort(-extra) if extra[j] > 0]
        count([i for i in rows if not kinds or chunks[i]["kind"] in kinds][:6], weights["keywords"])

    def value(chunk):
        if chunk["file"].startswith(".github/"):
            return CHORES
        return PROSE if chunk["kind"] in PROSE_KINDS else 1

    worth = {i: total * value(chunks[i]) for i, total in totals.items()}
    # A page of docs can describe the code in the same words as the question and
    # push the code itself out. The code is what the reader wants to see.
    prose_left = limit if _ABOUT_SETUP.search(question) else max(2, limit // 4)
    picked: list[dict] = []
    for i in sorted(worth, key=worth.get, reverse=True):
        chunk = chunks[i]
        if chunk["kind"] in PROSE_KINDS and prose_left <= 0:
            continue
        # A function and the one it sits inside would show the same lines twice.
        if any(_overlaps(chunk, p) or _copies(chunk, p) for p in picked):
            continue
        picked.append(chunk)
        prose_left -= chunk["kind"] in PROSE_KINDS
        if len(picked) == limit:
            break
    return picked


_HELPERS = re.compile(r"(^|/)(utils?|helpers?|ui|common|shared|constants|types|config|errors?|middleware)(/|$)", re.I)


def with_neighbours(index: RepoIndex, picked: list[dict], extra: int = 6) -> list[dict]:
    """Adds what the best matches call and are called by. A question about a flow
    usually matches one or two of its steps; these are the steps around them.

    Goes two steps out, because the start and the end of a flow rarely share any
    words with the question: "is a site down" matches the check, not the incident
    it opens. Helpers that everything uses say little, so they come last."""
    have = {c["id"] for c in picked}
    votes: dict[str, float] = {}

    def spread(chunk, strength):
        for other in (*chunk["after"], *chunk["before"][:3]):
            if other not in index.by_id:
                continue
            near = index.chunks[index.by_id[other]]
            helper = _HELPERS.search(near["file"]) or len(near["calledBy"]) >= 6
            votes[other] = votes.get(other, 0) + strength * (0.15 if helper else 1)

    best = [c for c in picked if c["kind"] not in PROSE_KINDS][:5]
    for place, chunk in enumerate(best):
        spread(chunk, 1 / (place + 2))
    for other, strength in list(votes.items()):
        spread(index.chunks[index.by_id[other]], strength * 0.6)
    votes = {other: v for other, v in votes.items() if other not in have}
    added = []
    for other in sorted(votes, key=votes.get, reverse=True):
        chunk = index.chunks[index.by_id[other]]
        if chunk["endLine"] - chunk["startLine"] < 2 or any(_overlaps(chunk, p) or _copies(chunk, p) for p in (*picked, *added)):
            continue
        added.append(chunk)
        if len(added) == extra:
            break
    return picked + added


def tour(index: RepoIndex, question: str, question_vector=None, terms=()) -> list[dict]:
    """Pieces for a question about the whole repo: the best of its docs, then the
    pieces that direct each part of it."""
    prose = [c for c in index.chunks if c["kind"] == "doc"]
    wanted = re.compile(r"overview|architect|how it works|what (it|is)|about|features?|stack|design|flow|introduction", re.I)
    # Text that came with a project template says nothing about this project.
    template = re.compile(r"learn more|deploy on vercel|getting started|expanding the eslint|bootstrapped with|this template provides", re.I)
    prose = [c for c in prose if not template.search(c["name"] + " " + c["code"][:300])]
    prose.sort(key=lambda c: (not c["pinned"], not wanted.search(c["name"]), c["file"].count("/")))
    landmarks = [c for c in index.chunks if c["landmark"]]
    picked = prose[:3] + landmarks
    # Room for a few direct matches, for "the overall system and its reports".
    for chunk in search(index, question, question_vector, 6, terms=terms):
        if chunk["id"] not in {c["id"] for c in picked} and chunk["kind"] not in PROSE_KINDS and not any(_copies(chunk, p) for p in picked):
            picked.append(chunk)
    return picked[:20]


def is_broad(question: str) -> bool:
    return bool(ABOUT_THE_WHOLE.search(question))


def find(index: RepoIndex, question: str, question_vector=None, terms=(), broad=False) -> tuple[list[dict], bool]:
    """Everything to read before answering, and whether it's about the whole repo."""
    if broad or is_broad(question):
        return tour(index, question, question_vector, terms), True
    return with_neighbours(index, search(index, question, question_vector, 10, terms=terms)), False
