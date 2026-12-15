"""Row fingerprints: detect the same data even when the file's bytes differ.

A byte hash misses a trailing newline, CRLF line endings, a removed row or a
renamed column. A row fingerprint hashes each row's *values* after
normalization (trimmed, case-folded, numbers in one canonical form), so two
files share fingerprints exactly where they share rows.

* ``row_fingerprints(frame)``: order-insensitive over columns and ignoring
  column names. Used to stop synthetic data being re-uploaded as "real".
* ``row_fingerprints(frame, columns)``: over the named columns, in order. Used
  to find evaluation rows the model was trained on.
"""

from __future__ import annotations

from typing import Optional, Sequence

import numpy as np
import pandas as pd
from pandas.util import hash_array


def _normalized(series: pd.Series) -> np.ndarray:
    s = series.astype(object)
    num = pd.to_numeric(s, errors="coerce")
    text = s.where(s.notna(), "").astype(str).str.strip().str.casefold()
    canon = np.where(num.notna(), num.map(lambda v: repr(float(v)) if pd.notna(v) else ""), text)
    return np.asarray(canon, dtype=object)


def row_fingerprints(frame: pd.DataFrame, columns: Optional[Sequence[str]] = None) -> np.ndarray:
    """uint64 fingerprint per row."""
    if len(frame) == 0:
        return np.zeros(0, dtype=np.uint64)
    if columns is None:
        # Order-insensitive: the sum (mod 2^64) of per-cell hashes.
        acc = np.zeros(len(frame), dtype=np.uint64)
        for c in frame.columns:
            acc += hash_array(_normalized(frame[c]))
        return acc
    acc = np.zeros(len(frame), dtype=np.uint64)
    mult = np.uint64(1099511628211)  # FNV prime: position matters
    for c in columns:
        acc = acc * mult + hash_array(_normalized(frame[c]))
    return acc


def overlap(candidate: np.ndarray, reference: np.ndarray) -> np.ndarray:
    """Boolean mask over ``candidate``: rows whose fingerprint appears in ``reference``."""
    if len(candidate) == 0 or len(reference) == 0:
        return np.zeros(len(candidate), dtype=bool)
    return np.isin(candidate, reference)
