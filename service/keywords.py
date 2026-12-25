"""Keyword search tuned for code.

Names are split into words, so "client address" can find clientAddress, and
words are reduced to their stem, so "rendering" can find render.
"""
import math
import re
from functools import lru_cache

import numpy as np
import snowballstemmer
from rank_bm25 import BM25Okapi

_stemmer = snowballstemmer.stemmer("english")


@lru_cache(maxsize=50_000)
def _stem(word: str) -> str:
    # Code repeats itself: without the cache, a 145-file repo took 13 seconds.
    return _stemmer.stemWord(word)


_WORD = re.compile(r"[A-Za-z_$][A-Za-z0-9_$]*")
_PARTS = re.compile(r"[A-Z]+(?=[A-Z][a-z])|[A-Z]?[a-z]+|[A-Z]+|\d+")

_NOISE = set(
    "a an and are as at be been but by can could did do does doing for from had has have how i if in into is it its "
    "me my of on or our should so than that the their them then there these they this to use used uses using was we "
    "were what when where which who why will with would you your "
    # Words that are in nearly every piece of code
    "const let var function return def self class new import export async await true false null none undefined".split()
)


def words(text: str) -> list[str]:
    found = []
    for name in _WORD.findall(text):
        whole = name.lower().strip("_$")
        parts = [p.lower() for p in _PARTS.findall(name)]
        if len(parts) > 1:
            found.append(whole)
        for part in parts:
            if len(part) > 1 and part not in _NOISE:
                found.append(_stem(part))
    return found


class _BM25(BM25Okapi):
    """The usual formula scores a word at zero or below once half the pieces
    contain it, so small repos found nothing. This one always stays positive."""

    def _calc_idf(self, nd):
        for word, count in nd.items():
            self.idf[word] = math.log(1 + (self.corpus_size - count + 0.5) / (count + 0.5))


class KeywordIndex:
    def __init__(self, chunks: list[dict]):
        # A match in the name says more than one deep in the body.
        documents = [
            words(c["name"]) * 4 + words(c["file"]) * 2 + words(c["doc"]) * 2 + words(c["code"])
            for c in chunks
        ]
        self._bm25 = _BM25([d or ["_"] for d in documents], b=0.6) if chunks else None

    def scores(self, question: str) -> np.ndarray:
        if self._bm25 is None:
            return np.zeros(0)
        return self._bm25.get_scores(words(question))
