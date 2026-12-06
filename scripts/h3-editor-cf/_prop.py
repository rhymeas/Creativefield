"""Zero-dependency seeded shrinking property-test harness for Film Studio Python tests."""
from __future__ import annotations

import math
import random
from typing import Any, Callable, Iterable


class Arb:
    def __init__(self, gen: Callable[[random.Random], Any], shrink: Callable[[Any], Iterable[Any]] | None = None):
        self.gen = gen
        self._shrink = shrink or _default_shrink

    def shrink(self, value: Any) -> Iterable[Any]:
        return self._shrink(value)

    def map(self, fn: Callable[[Any], Any]) -> "Arb":
        # Mapped values still keep raw values shrinkable when wrapped via tuples/builds,
        # so map runs without inventing inverse maps.
        return Arb(lambda r: fn(self.gen(r)), lambda _v: ())

    def filter(self, pred: Callable[[Any], bool], max_tries: int = 200) -> "Arb":
        def _gen(r: random.Random) -> Any:
            for _ in range(max_tries):
                v = self.gen(r)
                if pred(v):
                    return v
            raise RuntimeError("Arb.filter exhausted max_tries")

        def _shr(v: Any) -> Iterable[Any]:
            for cand in self.shrink(v):
                if pred(cand):
                    yield cand

        return Arb(_gen, _shr)


def _default_shrink(v: Any) -> Iterable[Any]:
    return ()


def _shrink_int(n: int, lo: int, hi: int) -> Iterable[int]:
    target = 0 if lo <= 0 <= hi else (lo if abs(lo) <= abs(hi) else hi)
    if n == target:
        return
    yield target
    diff = n - target
    step = abs(diff) // 2
    while step >= 1:
        cand = target + (diff - (step if diff > 0 else -step))
        if lo <= cand <= hi and cand != n:
            yield cand
        step //= 2


def ints(lo: int = -100, hi: int = 100) -> Arb:
    return Arb(lambda r: r.randint(lo, hi), lambda v: _shrink_int(v, lo, hi))


def _shrink_float(x: float, lo: float, hi: float) -> Iterable[float]:
    if not math.isfinite(x):
        return
    target = 0.0 if lo <= 0.0 <= hi else lo
    if x == target:
        return
    yield target
    for frac in (0.5, 0.25, 0.75):
        cand = target + (x - target) * frac
        if lo <= cand <= hi and cand != x:
            yield cand
    r = round(x, 2)
    if lo <= r <= hi and r != x:
        yield r


def floats(lo: float = -10.0, hi: float = 10.0, allow_nan: bool = False) -> Arb:
    def _gen(r: random.Random) -> float:
        if allow_nan and r.random() < 0.05:
            return r.choice([float("nan"), float("inf"), float("-inf")])
        pick = r.random()
        if pick < 0.06:
            return float(lo)
        if pick < 0.12:
            return float(hi)
        if pick < 0.18 and lo <= 0.0 <= hi:
            return 0.0
        return r.uniform(lo, hi)

    return Arb(_gen, lambda v: _shrink_float(v, lo, hi))


def bools() -> Arb:
    return Arb(lambda r: r.random() < 0.5, lambda v: (False,) if v else ())


def just(value: Any) -> Arb:
    return Arb(lambda _r: value, lambda _v: ())


def sampled_from(seq: Iterable[Any]) -> Arb:
    items = list(seq)
    if not items:
        raise ValueError("sampled_from requires non-empty sequence")
    return Arb(lambda r: items[r.randrange(len(items))], lambda v: (items[0],) if v != items[0] else ())


def one_of(*arbs: Arb) -> Arb:
    def _gen(r: random.Random) -> Any:
        return r.choice(arbs).gen(r)

    return Arb(_gen, lambda _v: ())


def text(alphabet: str = "abcdefghijklmnopqrstuvwxyz0123456789_- ", min_len: int = 0, max_len: int = 16) -> Arb:
    def _gen(r: random.Random) -> str:
        n = r.randint(min_len, max_len)
        return "".join(alphabet[r.randrange(len(alphabet))] for _ in range(n))

    def _shr(s: str) -> Iterable[str]:
        if len(s) > min_len:
            yield s[:min_len]
            mid = max(min_len, len(s) // 2)
            if mid < len(s):
                yield s[:mid]
                yield s[len(s) - mid:]

    return Arb(_gen, _shr)


def lists(elem: Arb, min_len: int = 0, max_len: int = 16) -> Arb:
    def _gen(r: random.Random) -> list[Any]:
        n = r.randint(min_len, max_len)
        return [elem.gen(r) for _ in range(n)]

    def _shr(xs: list[Any]) -> Iterable[list[Any]]:
        if len(xs) > min_len:
            if min_len == 0:
                yield []
            mid = len(xs) // 2
            if mid >= min_len and mid < len(xs):
                yield xs[:mid]
                yield xs[len(xs) - mid:]
            for i in range(len(xs)):
                if len(xs) - 1 >= min_len:
                    yield xs[:i] + xs[i + 1:]
        for i, item in enumerate(xs):
            for c in elem.shrink(item):
                nxt = list(xs)
                nxt[i] = c
                yield nxt

    return Arb(_gen, _shr)


def tuples(*arbs: Arb) -> Arb:
    def _gen(r: random.Random) -> tuple[Any, ...]:
        return tuple(a.gen(r) for a in arbs)

    def _shr(t: tuple[Any, ...]) -> Iterable[tuple[Any, ...]]:
        for i, a in enumerate(arbs):
            for c in a.shrink(t[i]):
                lst = list(t)
                lst[i] = c
                yield tuple(lst)

    return Arb(_gen, _shr)


def fixed_dict(mapping: dict[str, Arb]) -> Arb:
    keys = list(mapping.keys())

    def _gen(r: random.Random) -> dict[str, Any]:
        return {k: mapping[k].gen(r) for k in keys}

    def _shr(d: dict[str, Any]) -> Iterable[dict[str, Any]]:
        for k in keys:
            for c in mapping[k].shrink(d[k]):
                nxt = dict(d)
                nxt[k] = c
                yield nxt

    return Arb(_gen, _shr)


def check(prop: Callable[..., Any], *arbs: Arb, cases: int = 80, seed: int = 0xCF2026) -> None:
    rng = random.Random(seed)
    for case_idx in range(cases):
        vals = tuple(a.gen(rng) for a in arbs)
        try:
            res = prop(*vals)
            if res is False:
                raise AssertionError("Property returned False")
        except Exception as exc:
            best_vals = vals
            best_exc = exc
            for _ in range(120):
                improved = False
                for i, a in enumerate(arbs):
                    for cand in a.shrink(best_vals[i]):
                        trial = list(best_vals)
                        trial[i] = cand
                        try:
                            r = prop(*trial)
                            if r is False:
                                raise AssertionError("Property returned False")
                        except Exception as s_exc:
                            best_vals = tuple(trial)
                            best_exc = s_exc
                            improved = True
                            break
                    if improved:
                        break
                if not improved:
                    break
            raise AssertionError(
                f"Property {getattr(prop, '__name__', '<prop>')} falsified on case {case_idx} (seed={seed}); "
                f"minimal counterexample={best_vals!r}; error={best_exc!r}"
            ) from best_exc


def given(*arbs: Arb, cases: int = 80, seed: int = 0xCF2026) -> Callable[[Callable[..., Any]], Callable[[], None]]:
    def decorator(fn: Callable[..., Any]) -> Callable[[], None]:
        def runner() -> None:
            check(fn, *arbs, cases=cases, seed=seed)

        runner.__name__ = fn.__name__
        runner.__doc__ = fn.__doc__
        runner.__qualname__ = fn.__qualname__
        return runner

    return decorator
