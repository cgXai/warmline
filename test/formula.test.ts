/** The advice compares two futures: compact now, or wait for the automatic compaction. All through the command line, on learned constants. */
import { describe, expect, it } from "vitest";
import { calls, compaction, line, near, projects, runOn } from "./helpers.ts";

/** The clock of these tests. */
const NOW = Date.UTC(2026, 0, 20, 12);
/** What the planted compactions teach: the trigger, the context after, and what a compaction costs besides reading the old context (5 x 37,000 written). */
const [AUTO, AFTER, COST] = [367_000, 100_000, 185_000];
/** Opus 5.6's cache-read price over its input price. */
const READ = 0.05;

/** Five compactions of another session, which teach the constants. */
const TAUGHT = Array.from({ length: 5 }, (_none, i) => compaction(NOW - (i + 2) * 3_600_000, { id: `mark-${String(i)}`, before: AUTO }, AFTER)).flat();

/** The JSON of a run on one live session with this context and growth, the compactions learned from beside it. */
async function report(context: number, growth: number, ...flags: string[]): Promise<unknown> {
  const live = calls(NOW - 120_000, [context - growth, context]).map((one) => line(one));
  const { status, out } = await runOn(projects({ taught: TAUGHT, live }), NOW, "--json", ...flags);
  expect(status).toBe(0);
  return JSON.parse(out);
}

/** The first session's row, as these expectations match it. */
function row(fields: Readonly<Record<string, unknown>>): unknown {
  return expect.objectContaining({ sessions: [expect.objectContaining(fields)] });
}

/** What waiting costs more than compacting now, counted call by call, over so many cycles that where the count ends hardly matters. */
function counted(context: number, growth: number): number {
  const cycle = Math.round((AUTO - AFTER) / growth);
  const path = (now: boolean): number => {
    let [live, cost, sum] = now ? [AFTER, COST + READ * context, 0] : [context, 0, 0];
    for (let i = 0; i < 61 * cycle; i += 1) {
      if (live >= AUTO) [live, cost] = [AFTER, cost + COST + READ * live];
      cost += READ * (live + growth / 2);
      live += growth;
      if (i >= 60 * cycle) sum += cost;
    }
    return sum / cycle;
  };
  return path(false) - path(true);
}

describe("the best context to compact at", () => {
  // 100000 + sqrt(2 x (185000 + 0.05 x 100000) x 1200 / 0.05) = 195499
  it("turns the advice from keep to compact now, far below the automatic trigger", async () => {
    expect(await report(195_000, 1200, "--floor", "0")).toEqual(row({ advice: "keep" }));
    expect(await report(196_000, 1200, "--floor", "0")).toEqual(row({ advice: "compact now" }));
  });

  it("is given as a range: the summary's length is not measured, from none to Claude Code's own size after", async () => {
    // With no summary at all: 100000 + sqrt(2 x 5000 x 1200 / 0.05) = 115492
    const got = await report(200_000, 1200);
    expect(got).toEqual(row({ best: { low: near(115_492), high: near(195_499) } }));
    expect(got).toMatchObject({ constants: { cost: { value: 185_000 }, costLow: { value: 0 } } });
  });

  it("is lower when the context grows more slowly, and never past the automatic trigger", async () => {
    expect(await report(200_000, 300)).toEqual(row({ best: { low: near(107_746), high: near(147_749) } }));
    expect(await report(200_000, 20_000)).toEqual(row({ best: { low: near(163_246), high: AUTO }, advice: "keep" }));
  });
});

describe("the saving", () => {
  it.each([[150_000, 1200], [200_000, 1200], [240_000, 900], [300_000, 1500], [350_000, 1200]])("is what counting both futures call by call gives: context %i, growth %i", async (context, growth) => {
    const wanted = counted(context, growth);
    expect(await report(context, growth)).toEqual(row({ saving: near(wanted, -4) }));
  });

  it("is never worth it just after a compaction, whatever the thresholds", async () => {
    expect(await report(AFTER, 1200, "--floor", "0", "--min", "0")).toEqual(row({ advice: "keep" }));
  });

  it("is nothing at the automatic trigger, past it, or without growth: keep", async () => {
    for (const [context, growth] of [[AUTO, 1200], [400_000, 1200], [350_000, 0]] as const) {
      expect(await report(context, growth, "--floor", "0", "--min", "0")).toEqual(row({ saving: 0, advice: "keep" }));
    }
  });
});

describe("the guard on quality", () => {
  it("keeps every context until the user sets a floor, and then keeps those under it", async () => {
    expect(await report(300_000, 1200)).toEqual(row({ advice: "keep", timesCompactions: null }));
    expect(await report(299_999, 1200, "--floor", "300000")).toEqual(row({ advice: "keep", timesCompactions: null }));
    expect(await report(300_000, 1200, "--floor", "300000")).toEqual(row({ advice: "compact now" }));
  });

  it("tells beside each compact now how many times more compactions following it means", async () => {
    // At the best context, 267000 / 95499; at the floor, 267000 / 200000
    expect(await report(310_000, 1200, "--floor", "0")).toEqual(row({ timesCompactions: near(2.796, 3) }));
    expect(await report(310_000, 1200, "--floor", "300000")).toEqual(row({ timesCompactions: near(1.335, 3) }));
  });
});
