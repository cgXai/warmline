import { describe, expect, it } from "vitest";
import { DEFAULTS, FLOOR, MIN, advise, estimate } from "../src/model.ts";
import type { Constants, SessionState } from "../src/model.ts";

/** An Opus 5.6 session at 200k, growing by 1k a call. */
const opus: SessionState = { ctx: 200_000, growth: 1000, window1m: false, cacheRead: 0.05, factor: 1, ended: false };

/** Constants of round numbers, for the sums worked out by hand. */
const KNOWN: Constants = { auto: 367_000, autoSource: "default", autoSamples: 290, auto1m: undefined, auto1mSamples: 0, post: 36_000, cost: 220_000, source: "default", samples: 290 };

describe("the estimate", () => {
  it("cites its defaults: one user, 7 days, 628 automatic compactions", () => {
    expect(DEFAULTS).toEqual({ auto: 367_000, autoSource: "default", autoSamples: 628, auto1m: undefined, auto1mSamples: 0, post: 100_000, cost: 370_000, source: "default", samples: 627 });
    expect(FLOOR).toBe(150_000);
    expect(MIN).toBe(1_000_000);
  });

  it("counts the calls left and the cache reads avoided, minus the compaction's cost (hand-computed)", () => {
    // n = floor(167000 / 1000) = 167; 0.05 * (200000 - 36000) * 167 - 220000
    expect(estimate(opus, KNOWN)).toEqual({ calls: 167, saving: 1_149_400 });
    // n = floor(67000 / 5000) = 13; 0.05 * 264000 * 13 - 220000 = -48400
    expect(estimate({ ...opus, ctx: 300_000, growth: 5000 }, KNOWN)).toEqual({ calls: 13, saving: -48_400 });
  });

  it("scales the saving by the model's price, the compaction's cost included", () => {
    expect(estimate({ ...opus, factor: 0.5 }, KNOWN)).toEqual({ calls: 167, saving: 574_700 });
    expect(estimate({ ...opus, cacheRead: 0.1 }, KNOWN)).toEqual({ calls: 167, saving: 2_518_800 });
  });

  it("finds nothing to save with no growth, negative growth, or a context at or past the trigger", () => {
    expect(estimate({ ...opus, growth: 0 }, KNOWN)).toEqual({ calls: 0, saving: 0 });
    expect(estimate({ ...opus, growth: -10 }, KNOWN)).toEqual({ calls: 0, saving: 0 });
    expect(estimate({ ...opus, ctx: 367_000 }, KNOWN)).toEqual({ calls: 0, saving: 0 });
    expect(estimate({ ...opus, ctx: 400_000 }, KNOWN)).toEqual({ calls: 0, saving: 0 });
  });

  it("counts whole calls only", () => {
    // 167000 / 1001 = 166.83
    expect(estimate({ ...opus, growth: 1001 }, KNOWN)?.calls).toBe(166);
  });

  it("uses the 1M trigger for a 1M window, and gives none when it was not learned", () => {
    const learned: Constants = { ...KNOWN, auto1m: 950_000 };
    // n = floor(550000 / 10000) = 55; 0.05 * (400000 - 36000) * 55 - 220000
    expect(estimate({ ...opus, ctx: 400_000, growth: 10_000, window1m: true }, learned)).toEqual({ calls: 55, saving: 781_000 });
    expect(estimate({ ...opus, window1m: true }, KNOWN)).toBeUndefined();
  });
});

describe("the advice", () => {
  const exact: Constants = { ...KNOWN, cost: 369_400 }; // 0.05 * 164000 * 167 - 369400 = 1,000,000 exactly

  it("keeps a saving one under MIN, and compacts at MIN", () => {
    expect(advise(opus, { ...exact, cost: 369_401 }, MIN, FLOOR).advice).toBe("keep");
    expect(advise(opus, exact, MIN, FLOOR)).toEqual({ advice: "compact now", estimate: { calls: 167, saving: 1_000_000 } });
  });

  it("keeps a context one under FLOOR, whatever the saving, and advises at FLOOR", () => {
    const free: Constants = { ...KNOWN, cost: 0 };
    expect(advise({ ...opus, ctx: FLOOR }, free, MIN, FLOOR).advice).toBe("compact now");
    expect(advise({ ...opus, ctx: FLOOR - 1 }, free, MIN, FLOOR).advice).toBe("keep");
  });

  it("advises a clear at the next boundary when the task has ended", () => {
    expect(advise({ ...opus, ended: true }, KNOWN, MIN, FLOOR).advice).toBe("clear at next boundary");
  });

  it("keeps an ended session when the saving is small", () => {
    expect(advise({ ...opus, ended: true, growth: 0 }, KNOWN, MIN, FLOOR).advice).toBe("keep");
  });

  it("says unknown, with no estimate, for a 1M window whose trigger was not learned", () => {
    expect(advise({ ...opus, window1m: true }, KNOWN, MIN, FLOOR)).toEqual({ advice: "unknown", estimate: undefined });
  });

  it("takes MIN and FLOOR from the caller", () => {
    expect(advise(opus, KNOWN, 2_000_000, FLOOR).advice).toBe("keep");
    expect(advise(opus, KNOWN, MIN, 250_000).advice).toBe("keep");
  });
});
