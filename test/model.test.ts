import { describe, expect, it } from "vitest";
import { DEFAULTS, MIN, advise, estimate } from "../src/model.ts";
import type { Constants, SessionState } from "../src/model.ts";
import { near } from "./helpers.ts";

/** An Opus 5.6 session at 200k, growing by 1k a call. */
const opus: SessionState = { ctx: 200_000, growth: 1000, window1m: false, cacheRead: 0.05, factor: 1, ended: false };

/** Constants of round numbers, for the sums worked out by hand. */
const KNOWN: Constants = { ...DEFAULTS, auto: 300_000, post: 100_000, cost: 155_000, costLow: 85_000 };

/** The best contexts there: 100000 + sqrt(2 x (85000 + 5000) x 1000 / 0.05), and the same with 155000. */
const BEST = { low: 160_000, high: 180_000 };

describe("the estimate", () => {
  it("has cited defaults: one user, 7 days, 628 automatic compactions", () => {
    expect(DEFAULTS).toEqual({ auto: 367_000, autoSource: "default", autoSamples: 628, auto1m: undefined, auto1mSamples: 0, post: 100_000, cost: 344_000, costLow: 150_000, source: "default", samples: 627 });
    expect(MIN).toBe(0);
  });

  it("compares the two futures (hand-computed)", () => {
    // 100 calls x (0.05*100000/2 - (155000 + 0.05*300000)*1000/200000) + 0.05*100000 = 100 x (2500 - 850) + 5000
    expect(estimate(opus, KNOWN)).toEqual({ calls: 100, saving: 170_000, best: BEST, cycle: 200_000 });
    // 10 calls x (3750 - 4250) + 2500
    expect(estimate({ ...opus, ctx: 250_000, growth: 5000 }, KNOWN)).toMatchObject({ calls: 10, saving: -2500 });
  });

  it("scales the saving by the model's price, and weighs reads by its cache-read ratio", () => {
    expect(estimate({ ...opus, factor: 0.5 }, KNOWN)).toEqual({ calls: 100, saving: 85_000, best: BEST, cycle: 200_000 });
    // 100 x (5000 - 925) + 10000
    expect(estimate({ ...opus, cacheRead: 0.1 }, KNOWN)?.saving).toBeCloseTo(417_500, 6);
  });

  it("finds nothing to save, and no best context, without growth", () => {
    const none = { calls: 0, saving: 0, best: undefined, cycle: 200_000 };
    expect(estimate({ ...opus, growth: 0 }, KNOWN)).toEqual(none);
    expect(estimate({ ...opus, growth: -10 }, KNOWN)).toEqual(none);
  });

  it("finds nothing to save at or past the trigger", () => {
    expect(estimate({ ...opus, ctx: 300_000 }, KNOWN)).toEqual({ calls: 0, saving: 0, best: BEST, cycle: 200_000 });
    expect(estimate({ ...opus, ctx: 400_000 }, KNOWN)).toEqual({ calls: 0, saving: 0, best: BEST, cycle: 200_000 });
  });

  it("finds nothing to save when a compaction leaves as much as the trigger, or more", () => {
    expect(estimate(opus, { ...KNOWN, post: 300_000 })).toEqual({ calls: 0, saving: 0, best: undefined, cycle: 0 });
    expect(estimate(opus, { ...KNOWN, post: 310_000 })).toEqual({ calls: 0, saving: 0, best: undefined, cycle: -10_000 });
  });

  it("shows whole calls only, and saves on the exact number", () => {
    // 66.67 calls x (2500 - 1275) + 5000
    const got = estimate({ ...opus, growth: 1500 }, KNOWN);
    expect(got?.calls).toBe(66);
    expect(got?.saving).toBeCloseTo(86_666.67, 2);
  });

  it("uses the 1M trigger for a 1M window, and gives none when it was not learned", () => {
    // 40 x (10000 - (155000 + 45000)*10000/800000) + 20000
    expect(estimate({ ...opus, ctx: 500_000, growth: 10_000, window1m: true }, { ...KNOWN, auto1m: 900_000 })).toMatchObject({ calls: 40, saving: 320_000, cycle: 800_000 });
    expect(estimate({ ...opus, window1m: true }, KNOWN)).toBeUndefined();
  });

  it("puts the best context at the trigger at most", () => {
    expect(estimate({ ...opus, growth: 10_000 }, KNOWN)?.best).toEqual({ low: near(289_737), high: 300_000 });
  });
});

describe("the advice", () => {
  it("never advises to compact without a floor: the sessions compact by themselves", () => {
    for (const ctx of [180_000, 200_000, 299_999]) expect(advise({ ...opus, ctx }, KNOWN, 0, undefined)).toMatchObject({ advice: "keep", times: undefined });
    expect(advise(opus, KNOWN, 0, undefined).estimate).toEqual(estimate(opus, KNOWN));
  });

  it("still advises a clear without a floor, from the best context, for a session the user says has ended", () => {
    expect(advise({ ...opus, ctx: 179_999, ended: true }, KNOWN, 0, undefined).advice).toBe("keep");
    expect(advise({ ...opus, ctx: 180_000, ended: true }, KNOWN, 0, undefined)).toMatchObject({ advice: "clear at next boundary", times: 2.5 });
    expect(advise({ ...opus, ctx: 199_999, ended: true }, KNOWN, 0, 200_000).advice).toBe("keep");
  });

  it("compacts from the best context's higher end, and keeps one under it", () => {
    expect(advise({ ...opus, ctx: 179_999 }, KNOWN, 0, 0)).toMatchObject({ advice: "keep", times: undefined });
    expect(advise({ ...opus, ctx: 180_000 }, KNOWN, 0, 0)).toMatchObject({ advice: "compact now", times: 2.5 });
  });

  it("compacts from the floor when it is higher, which means fewer more compactions", () => {
    expect(advise({ ...opus, ctx: 199_999 }, KNOWN, 0, 200_000).advice).toBe("keep");
    expect(advise(opus, KNOWN, 0, 200_000)).toEqual({ advice: "compact now", estimate: { calls: 100, saving: 170_000, best: BEST, cycle: 200_000 }, times: 2 });
  });

  it("keeps a saving at the minimum, and compacts over it", () => {
    expect(advise(opus, KNOWN, 170_000, 0).advice).toBe("keep");
    expect(advise(opus, KNOWN, 169_999, 0).advice).toBe("compact now");
  });

  it("keeps when there is nothing to save, even with no threshold", () => {
    expect(advise({ ...opus, ctx: 300_000 }, KNOWN, 0, 0).advice).toBe("keep");
    expect(advise({ ...opus, growth: 0 }, KNOWN, 0, 0).advice).toBe("keep");
  });

  it("advises a clear at the next boundary when the task has ended, and keeps it when the saving is small", () => {
    expect(advise({ ...opus, ended: true }, KNOWN, 0, 0)).toMatchObject({ advice: "clear at next boundary", times: 2.5 });
    expect(advise({ ...opus, ended: true, growth: 0 }, KNOWN, 0, 0).advice).toBe("keep");
  });

  it("says unknown, with no estimate, for a 1M window whose trigger was not learned", () => {
    expect(advise({ ...opus, window1m: true }, KNOWN, 0, 0)).toEqual({ advice: "unknown", estimate: undefined, times: undefined });
  });
});
