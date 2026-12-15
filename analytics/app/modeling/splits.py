"""Train / validation / test splitting.

Splitting always happens before any preprocessing is fitted, so imputation,
scaling and encoding statistics are learned from training rows only.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional, Sequence

import numpy as np

from ..errors import bad_request


@dataclass
class SplitIndices:
    train: np.ndarray
    validation: np.ndarray
    test: np.ndarray
    strategy: str

    def sizes(self) -> dict:
        return {
            "train": int(len(self.train)),
            "validation": int(len(self.validation)),
            "test": int(len(self.test)),
            "strategy": self.strategy,
        }


def _round_half_up(x: float) -> int:
    return int(np.floor(x + 0.5))


def split_sizes(n: int, validation: float, test: float, min_eval: int = 2) -> tuple[int, int, int]:
    n_test = max(min_eval, _round_half_up(n * test))
    n_val = max(min_eval, _round_half_up(n * validation))
    n_train = n - n_val - n_test
    if n_train < max(min_eval, 2):
        raise bad_request(
            "insufficient_rows",
            f"Not enough rows ({n}) to create train/validation/test splits with the requested fractions.",
            {"rows": n, "validation": validation, "test": test},
        )
    return n_train, n_val, n_test


def split_indices(
    n: int,
    validation: float = 0.15,
    test: float = 0.15,
    strategy: str = "random",
    seed: int = 42,
    times: Optional[Sequence] = None,
    stratify: Optional[Sequence] = None,
    groups: Optional[Sequence] = None,
) -> SplitIndices:
    """Return positional indices for train / validation / test.

    * ``time``: rows are ordered by ``times`` (stable sort; original order if
      ``times`` is None) and split chronologically: train is the earliest block,
      then validation, then test. No shuffling.
    * ``random``: seeded permutation. If ``stratify`` labels are given, each
      class is split proportionally so rare classes appear in training.
    * ``groups`` (random only): rows sharing a group id (e.g. exact duplicates)
      always land in the same split, so a test row is never also a training
      row. Split sizes then match the requested fractions approximately.
    """
    n_train, n_val, n_test = split_sizes(n, validation, test)

    if strategy == "time":
        order = np.arange(n) if times is None else np.argsort(np.asarray(times), kind="stable")
        return SplitIndices(
            train=order[:n_train],
            validation=order[n_train : n_train + n_val],
            test=order[n_train + n_val :],
            strategy="time",
        )

    rng = np.random.default_rng(seed)
    if groups is not None:
        g = np.asarray(groups)
        uniq, inverse = np.unique(g, return_inverse=True)
        if len(uniq) < n:
            return _group_split(inverse, len(uniq), n_val, n_test, rng)
    if stratify is None:
        perm = rng.permutation(n)
        return SplitIndices(
            train=np.sort(perm[:n_train]),
            validation=np.sort(perm[n_train : n_train + n_val]),
            test=np.sort(perm[n_train + n_val :]),
            strategy="random",
        )

    labels = np.asarray(stratify)
    # Allocate test then validation per class using largest-remainder so totals match exactly.
    classes, inverse = np.unique(labels, return_inverse=True)
    groups = [rng.permutation(np.flatnonzero(inverse == k)) for k in range(len(classes))]
    test_alloc = _allocate([len(g) for g in groups], n_test)
    remaining = [len(g) - t for g, t in zip(groups, test_alloc)]
    val_alloc = _allocate(remaining, n_val)
    tr, va, te = [], [], []
    for g, t, v in zip(groups, test_alloc, val_alloc):
        te.extend(g[:t])
        va.extend(g[t : t + v])
        tr.extend(g[t + v :])
    return SplitIndices(
        train=np.sort(np.asarray(tr, dtype=int)),
        validation=np.sort(np.asarray(va, dtype=int)),
        test=np.sort(np.asarray(te, dtype=int)),
        strategy="random",
    )


def _group_split(inverse: np.ndarray, n_groups: int, n_val: int, n_test: int, rng: np.random.Generator) -> SplitIndices:
    sizes = np.bincount(inverse, minlength=n_groups)
    order = rng.permutation(n_groups)
    assign = np.zeros(n_groups, dtype=int)  # 0 train, 1 validation, 2 test
    filled_test = filled_val = 0
    for k in order:
        if filled_test < n_test:
            assign[k] = 2
            filled_test += sizes[k]
        elif filled_val < n_val:
            assign[k] = 1
            filled_val += sizes[k]
    if not (assign == 0).any() or not (assign == 1).any() or not (assign == 2).any():
        raise bad_request(
            "insufficient_rows",
            f"Only {n_groups} distinct rows: too few to split into train, validation and test without "
            "putting copies of the same row in more than one split.",
            {"distinct_rows": int(n_groups)},
        )
    row_assign = assign[inverse]
    return SplitIndices(
        train=np.flatnonzero(row_assign == 0),
        validation=np.flatnonzero(row_assign == 1),
        test=np.flatnonzero(row_assign == 2),
        strategy="random",
    )


def _allocate(counts: list[int], total: int) -> list[int]:
    """Split ``total`` across groups proportionally to ``counts`` (largest remainder),
    leaving at least one member of each group with >1 member for training."""
    s = sum(counts)
    if s == 0:
        return [0] * len(counts)
    raw = [c * total / s for c in counts]
    alloc = [int(np.floor(r)) for r in raw]
    caps = [max(c - 1, 0) if c > 1 else 0 for c in counts]
    alloc = [min(a, cap) for a, cap in zip(alloc, caps)]
    order = sorted(range(len(counts)), key=lambda i: (raw[i] - np.floor(raw[i])), reverse=True)
    missing = total - sum(alloc)
    while missing > 0:
        progressed = False
        for i in order:
            if missing == 0:
                break
            if alloc[i] < caps[i]:
                alloc[i] += 1
                missing -= 1
                progressed = True
        if not progressed:
            # Fall back: take from any group with members left (may empty a tiny class).
            for i in order:
                if missing == 0:
                    break
                if alloc[i] < counts[i]:
                    alloc[i] += 1
                    missing -= 1
                    progressed = True
            if not progressed:
                break
    return alloc
