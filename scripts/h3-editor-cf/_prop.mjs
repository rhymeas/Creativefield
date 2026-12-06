// Zero-dependency seeded shrinking property-test harness for Editor JS tests.
import assert from "node:assert/strict";

export function mulberry32(seed = 0xcf2026) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const arb = {
  int(lo = -100, hi = 100) {
    return {
      gen: (rng) => lo + Math.floor(rng() * (hi - lo + 1)),
      *shrink(v) {
        const target = lo <= 0 && 0 <= hi ? 0 : Math.abs(lo) <= Math.abs(hi) ? lo : hi;
        if (v === target) return;
        yield target;
        const diff = v - target;
        let step = Math.trunc(Math.abs(diff) / 2);
        while (step >= 1) {
          const cand = target + (diff - (diff > 0 ? step : -step));
          if (cand >= lo && cand <= hi && cand !== v) yield cand;
          step = Math.trunc(step / 2);
        }
      },
    };
  },

  float(lo = -10, hi = 10, { allowNaN = false } = {}) {
    return {
      gen(rng) {
        if (allowNaN && rng() < 0.05) return rng() < 0.5 ? NaN : rng() < 0.5 ? Infinity : -Infinity;
        const p = rng();
        if (p < 0.06) return lo;
        if (p < 0.12) return hi;
        if (p < 0.18 && lo <= 0 && hi >= 0) return 0;
        return lo + rng() * (hi - lo);
      },
      *shrink(v) {
        if (!Number.isFinite(v)) return;
        const target = lo <= 0 && 0 <= hi ? 0 : lo;
        if (v === target) return;
        yield target;
        for (const frac of [0.5, 0.25]) {
          const c = target + (v - target) * frac;
          if (c >= lo && c <= hi && c !== v) yield c;
        }
        const r = Math.round(v * 100) / 100;
        if (r >= lo && r <= hi && r !== v) yield r;
      },
    };
  },

  bool() {
    return {
      gen: (rng) => rng() < 0.5,
      *shrink(v) { if (v) yield false; },
    };
  },

  constant(v) {
    return { gen: () => v, *shrink() {} };
  },

  choose(items) {
    return {
      gen: (rng) => items[Math.floor(rng() * items.length)],
      *shrink(v) { if (v !== items[0]) yield items[0]; },
    };
  },

  string({ minLen = 0, maxLen = 16, alphabet = "abcdefghijklmnopqrstuvwxyz0123456789_- " } = {}) {
    return {
      gen(rng) {
        const n = minLen + Math.floor(rng() * (maxLen - minLen + 1));
        let out = "";
        for (let i = 0; i < n; i++) out += alphabet[Math.floor(rng() * alphabet.length)];
        return out;
      },
      *shrink(s) {
        if (s.length > minLen) {
          yield s.slice(0, minLen);
          const mid = Math.max(minLen, Math.floor(s.length / 2));
          if (mid < s.length) yield s.slice(0, mid);
        }
      },
    };
  },

  array(elem, { minLen = 0, maxLen = 16 } = {}) {
    return {
      gen(rng) {
        const n = minLen + Math.floor(rng() * (maxLen - minLen + 1));
        const out = [];
        for (let i = 0; i < n; i++) out.push(elem.gen(rng));
        return out;
      },
      *shrink(xs) {
        if (xs.length > minLen) {
          if (minLen === 0) yield [];
          const mid = Math.floor(xs.length / 2);
          if (mid >= minLen && mid < xs.length) yield xs.slice(0, mid);
          for (let i = 0; i < xs.length; i++) {
            if (xs.length - 1 >= minLen) yield [...xs.slice(0, i), ...xs.slice(i + 1)];
          }
        }
        for (let i = 0; i < xs.length; i++) {
          for (const c of elem.shrink(xs[i])) {
            const nxt = xs.slice();
            nxt[i] = c;
            yield nxt;
          }
        }
      },
    };
  },

  tuple(...elems) {
    return {
      gen: (rng) => elems.map((e) => e.gen(rng)),
      *shrink(t) {
        for (let i = 0; i < elems.length; i++) {
          for (const c of elems[i].shrink(t[i])) {
            const nxt = t.slice();
            nxt[i] = c;
            yield nxt;
          }
        }
      },
    };
  },

  record(spec) {
    const keys = Object.keys(spec);
    return {
      gen(rng) {
        const out = {};
        for (const k of keys) out[k] = spec[k].gen(rng);
        return out;
      },
      *shrink(obj) {
        for (const k of keys) {
          for (const c of spec[k].shrink(obj[k])) yield { ...obj, [k]: c };
        }
      },
    };
  },

  map(inner, fn) {
    return { gen: (rng) => fn(inner.gen(rng)), *shrink() {} };
  },
};

export function forall(name, strategy, pred, { cases = 80, seed = 0xcf2026 } = {}) {
  const rng = mulberry32(seed);
  for (let i = 0; i < cases; i++) {
    const val = strategy.gen(rng);
    try {
      const ok = pred(val);
      if (ok === false) assert.fail(`Predicate returned false`);
    } catch (err) {
      let best = val;
      let bestErr = err;
      for (let round = 0; round < 120; round++) {
        let improved = false;
        for (const cand of strategy.shrink(best)) {
          try {
            const r = pred(cand);
            if (r === false) assert.fail(`Predicate returned false`);
          } catch (sErr) {
            best = cand;
            bestErr = sErr;
            improved = true;
            break;
          }
        }
        if (!improved) break;
      }
      const msg = bestErr instanceof Error ? bestErr.message : String(bestErr);
      assert.fail(`[prop] "${name}" failed at case ${i} (seed=${seed}); shrunk=${JSON.stringify(best)}: ${msg}`);
    }
  }
}
