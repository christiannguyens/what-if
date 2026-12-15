from __future__ import annotations

import numpy as np
import pytest

from app.modeling.splits import split_indices


@pytest.mark.parametrize("n", [30, 101, 1000])
def test_random_split_disjoint_and_sized(n):
    s = split_indices(n, 0.15, 0.15, "random", seed=7)
    tr, va, te = set(s.train), set(s.validation), set(s.test)
    assert not (tr & va) and not (tr & te) and not (va & te)
    assert tr | va | te == set(range(n))
    assert abs(len(va) - n * 0.15) <= 1 and abs(len(te) - n * 0.15) <= 1
    again = split_indices(n, 0.15, 0.15, "random", seed=7)
    assert np.array_equal(s.test, again.test)


def test_time_split_is_chronological():
    rng = np.random.default_rng(0)
    times = rng.permutation(np.arange(200))  # shuffled timestamps
    s = split_indices(200, 0.2, 0.1, "time", times=times)
    t = np.asarray(times)
    assert t[s.train].max() < t[s.validation].min()
    assert t[s.validation].max() < t[s.test].min()
    assert (len(s.train), len(s.validation), len(s.test)) == (140, 40, 20)
    assert not set(s.train) & set(s.test)


def test_stratified_split_keeps_all_classes_in_train():
    labels = np.array(["a"] * 90 + ["b"] * 10)
    s = split_indices(100, 0.15, 0.15, "random", seed=1, stratify=labels)
    assert set(labels[s.train]) == {"a", "b"}
    assert len(s.validation) == 15 and len(s.test) == 15
    assert not set(s.train) & set(s.validation)
