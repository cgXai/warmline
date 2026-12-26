import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../src/model.ts";
import { compactionsOf, contextOf, isWindow1m, learn, segmentOf, sinceLast } from "../src/segment.ts";
import type { Compaction, Mark } from "../src/segment.ts";
import { call, calls } from "./helpers.ts";

/** When the synthetic calls start. */
const T0 = Date.UTC(2026, 0, 1);

/** An automatic compaction's mark: 300k before, 40k after by Claude Code's own count. */
function mark(at: number, more: Partial<Mark> = {}): Mark {
  return { id: `mark-${String(at)}`, at, auto: true, before: 300_000, summary: 40_000, ...more };
}

describe("a call's context", () => {
  it("is everything it sent: uncached input, cache reads and cache writes, not its output", () => {
    expect(contextOf({ at: 0, model: "m", usage: { input: 1, cacheRead: 20, cacheWrite5m: 300, cacheWrite1h: 4000, output: 50_000 } })).toBe(4321);
  });
});

describe("the segment since the last compaction", () => {
  it("is undefined for a session with no call", () => {
    expect(segmentOf([])).toBeUndefined();
  });

  it("is one call, with no growth, for a single call", () => {
    expect(segmentOf(calls(T0, [120_000]))).toEqual({ ctx: 120_000, growth: 0, calls: 1 });
  });

  it("runs back to the first call after one compaction", () => {
    // 300k -> 40k is a compaction; the segment is 40k, 50k, 60k, 70k
    expect(segmentOf(calls(T0, [200_000, 300_000, 40_000, 50_000, 60_000, 70_000]))).toEqual({ ctx: 70_000, growth: 10_000, calls: 4 });
  });

  it("stops at the latest of two compactions", () => {
    expect(segmentOf(calls(T0, [300_000, 30_000, 330_000, 33_000, 43_000]))).toEqual({ ctx: 43_000, growth: 10_000, calls: 2 });
  });

  it("stops at a call with no context (a gap)", () => {
    expect(segmentOf(calls(T0, [100_000, 0, 110_000, 120_000]))).toEqual({ ctx: 120_000, growth: 10_000, calls: 2 });
  });

  it("leaves out an older call less than half the next one (the context more than doubled)", () => {
    expect(segmentOf(calls(T0, [20_000, 100_000, 110_000]))).toEqual({ ctx: 110_000, growth: 10_000, calls: 2 });
  });

  it("keeps the boundaries: exactly half and exactly double are no break", () => {
    expect(segmentOf(calls(T0, [50_000, 100_000]))?.calls).toBe(2);
    expect(segmentOf(calls(T0, [200_000, 100_000]))?.calls).toBe(2);
    expect(segmentOf(calls(T0, [49_999, 100_000]))?.calls).toBe(1);
    expect(segmentOf(calls(T0, [200_001, 100_000]))?.calls).toBe(1);
  });

  it("measures the growth from the oldest call of the segment to the newest", () => {
    expect(segmentOf(calls(T0, [100_000, 103_000, 130_000]))).toEqual({ ctx: 130_000, growth: 15_000, calls: 3 });
  });

  it("can find a shrinking context: negative growth", () => {
    expect(segmentOf(calls(T0, [130_000, 100_000]))?.growth).toBe(-30_000);
  });
});

describe("the calls since the last compaction", () => {
  const made = calls(T0, [100_000, 110_000, 120_000]);

  it("are all of them without a mark", () => {
    expect(sinceLast(made, [])).toEqual(made);
  });

  it("are those after the latest mark, whatever the marks' order; a call at its very moment is before it", () => {
    expect(sinceLast(made, [mark(T0 + 60_000), mark(T0 - 1)])).toEqual(made.slice(2));
    expect(sinceLast(made, [mark(T0 + 59_999)])).toEqual(made.slice(1));
    expect(sinceLast(made, [mark(T0 + 120_000)])).toEqual([]);
  });
});

describe("the compactions in a session", () => {
  // The first call after: 10 input + 98,990 cache reads, 1000 output, Opus 5.6: 10 + 0.05*98990 + 5*1000 = 9959.5.
  // The summary call: 0.05*300000 read + 5*40000 written = 215000.
  const [last, next] = [call(T0, 299_000), call(T0 + 2, 99_000)];

  it("are Claude Code's marks, each with the context of the first call after it and its estimated cost", () => {
    expect(compactionsOf([call(T0 - 1, 298_000), last, next, call(T0 + 3, 100_000)], [mark(T0 + 1)])).toEqual([{ ...mark(T0 + 1), result: { after: 99_000, cost: 224_959.5 } }]);
  });

  it("are none without a mark, however far the context drops", () => {
    expect(compactionsOf([last, next], [])).toEqual([]);
  });

  it("cost input tokens of their own model, so the price factor is applied once, by the estimate", () => {
    // Sonnet 5.6 has Opus 5.6's multipliers and half its price: the same cost in its own tokens
    expect(compactionsOf([call(T0, 299_000, "claude-sonnet-5-6"), call(T0 + 2, 99_000, "claude-sonnet-5-6")], [mark(T0 + 1)])[0]?.result?.cost).toBe(224_959.5);
  });

  it("price the summary call at the model of the last call before, one at the mark's moment included, and the first call at its own", () => {
    // Opus 4.8 reads at 0.1: 0.1*300000 + 5*40000 = 230000
    expect(compactionsOf([call(T0, 1), call(T0 + 1, 299_000, "claude-opus-4-8"), next], [mark(T0 + 1)])[0]?.result?.cost).toBe(239_959.5);
  });

  it("pass over a copied call that holds no tokens", () => {
    expect(compactionsOf([last, call(T0 + 2, 0), call(T0 + 3, 99_000)], [mark(T0 + 1)])[0]?.result?.after).toBe(99_000);
  });

  it.each([
    ["no call before", [next], mark(T0 + 1)],
    ["no call after", [last], mark(T0 + 1)],
    ["no size after in the mark", [last, next], mark(T0 + 1, { summary: undefined })],
    ["no price for the model before", [call(T0, 299_000, "unknown"), next], mark(T0 + 1)],
    ["no price for the model after", [last, call(T0 + 2, 99_000, "unknown")], mark(T0 + 1)],
  ])("have no result with %s", (_name, made, one) => {
    expect(compactionsOf(made, [one])).toEqual([{ ...one, result: undefined }]);
  });
});

describe("learning the constants", () => {
  let count = 0;
  const drop = (before: number, after: number, cost = 200_000): Compaction => ({ ...mark(T0, { id: (count += 1), before }), result: { after, cost } });

  it("falls back to the cited defaults under 5 compactions", () => {
    expect(learn([drop(350_000, 30_000), drop(360_000, 30_000), drop(370_000, 30_000), drop(380_000, 30_000)])).toEqual(DEFAULTS);
  });

  it("still counts the compactions past 500k it saw but could not learn from", () => {
    expect(learn([drop(900_000, 40_000)])).toEqual({ ...DEFAULTS, auto1mSamples: 1 });
  });

  it("does not depend on the order of the compactions", () => {
    expect(learn([drop(90, 5, 4), drop(400, 1, 3), drop(1000, 4, 5), drop(200, 3, 1), drop(300, 2, 2)])).toMatchObject({ auto: 300, post: 3, cost: 3 });
  });

  it("counts a compaction with no result for the trigger only", () => {
    const four = [drop(350_000, 30_000), drop(360_000, 30_000), drop(370_000, 30_000), drop(380_000, 30_000)];
    expect(learn([...four, { ...drop(390_000, 0), result: undefined }])).toEqual({ ...DEFAULTS, auto: 370_000, autoSource: "learned", autoSamples: 5 });
  });

  it("counts a manual compaction for everything but the triggers", () => {
    const manual = [drop(350_000, 1, 1), drop(360_000, 2, 2), drop(370_000, 3, 3), drop(380_000, 4, 4), drop(900_000, 5, 5)].map((one) => ({ ...one, auto: false }));
    expect(learn(manual)).toEqual({ ...DEFAULTS, post: 3, cost: 3, source: "learned", samples: 5 });
  });

  it("counts an id once, and takes the copy whose result is known, whichever comes first", () => {
    const five = [drop(350_000, 1, 1), drop(360_000, 2, 2), drop(370_000, 3, 3), drop(380_000, 4, 4), drop(390_000, 5, 5)];
    const bare = five.map((one) => ({ ...one, result: undefined }));
    expect(learn([...five.slice(1), ...five.slice(1)])).toEqual(DEFAULTS);
    expect(learn([...bare, ...five])).toMatchObject({ autoSamples: 5, post: 3, samples: 5 });
    expect(learn([...five, ...bare])).toMatchObject({ autoSamples: 5, post: 3, samples: 5 });
  });

  it("takes the medians from 5 or more", () => {
    const got = learn([drop(350_000, 30_000, 100), drop(360_000, 31_000, 200), drop(370_000, 32_000, 300), drop(380_000, 33_000, 400), drop(390_000, 34_000, 500)]);
    expect(got).toEqual({ auto: 370_000, autoSource: "learned", autoSamples: 5, auto1m: undefined, auto1mSamples: 0, post: 32_000, cost: 300, source: "learned", samples: 5 });
  });

  it("takes the mean of the two middle values for an even count", () => {
    const got = learn([drop(100, 10, 1), drop(200, 20, 2), drop(300, 30, 3), drop(400, 40, 4), drop(500, 50, 5), drop(600, 60, 6)]);
    expect(got).toMatchObject({ auto: 350, post: 35, cost: 3.5, samples: 6 });
  });

  it("learns the 1M trigger apart, from compactions past 500k, and only from 5 of them", () => {
    const std = [drop(350_000, 30_000), drop(360_000, 30_000), drop(370_000, 30_000), drop(380_000, 30_000), drop(390_000, 30_000)];
    const big = [drop(900_000, 40_000), drop(910_000, 40_000), drop(920_000, 40_000), drop(930_000, 40_000)];
    expect(learn([...std, ...big]).auto1m).toBeUndefined();
    const got = learn([...std, ...big, drop(940_000, 40_000)]);
    expect(got.auto1m).toBe(920_000);
    expect(got.auto).toBe(370_000);
    expect(got).toMatchObject({ samples: 10, autoSamples: 5, auto1mSamples: 5 });
  });

  it("keeps the default standard trigger when the standard compactions are under 5", () => {
    const big = [drop(900_000, 40_000), drop(910_000, 40_000), drop(920_000, 40_000), drop(930_000, 40_000), drop(940_000, 40_000)];
    expect(learn(big)).toMatchObject({ auto: DEFAULTS.auto, autoSource: "default", autoSamples: 290, auto1m: 920_000, source: "learned", samples: 5 });
  });

  it("puts a compaction at exactly 500k with the standard ones", () => {
    const std = [drop(500_000, 1), drop(500_000, 1), drop(500_000, 1), drop(500_000, 1), drop(500_000, 1)];
    expect(learn(std)).toMatchObject({ auto: 500_000, auto1m: undefined });
  });
});

describe("a 1M window", () => {
  const [past, under] = [mark(T0 + 30_000, { before: 500_001 }), mark(T0 + 30_000, { before: 500_000 })];

  it("is a session past 500k since its last automatic compaction", () => {
    expect(isWindow1m(calls(T0, [300_000, 500_001, 40_000]), [])).toBe(true);
    expect(isWindow1m(calls(T0, [300_000, 500_000, 40_000]), [])).toBe(false);
    expect(isWindow1m(calls(T0, [600_000, 99_000]), [under])).toBe(false);
    expect(isWindow1m(calls(T0, [99_000, 600_000]), [under])).toBe(true);
    expect(isWindow1m([], [])).toBe(false);
  });

  it("is one whose last automatic compaction came past 500k, the latest in time deciding", () => {
    expect(isWindow1m(calls(T0, [600_000, 99_000]), [past])).toBe(true);
    const [old, late] = [mark(T0 - 1, { before: 900_000 }), mark(T0 - 1)];
    expect(isWindow1m([], [under, old])).toBe(false);
    expect(isWindow1m([], [past, late])).toBe(true);
  });

  it("is not told by a manual compaction, nor hidden by one", () => {
    expect(isWindow1m(calls(T0, [600_000, 99_000]), [{ ...under, auto: false }])).toBe(true);
    expect(isWindow1m(calls(T0, [99_000]), [mark(T0 - 1, { before: 900_000 }), { ...under, auto: false }])).toBe(true);
  });
});
