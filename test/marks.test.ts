/** The cases a first run on real transcripts showed the advice got wrong, each planted; all through the command line. */
import { describe, expect, it } from "vitest";
import { calls, compaction, line, markLine, projects, runOn } from "./helpers.ts";

/** The clock of these tests. */
const NOW = Date.UTC(2026, 0, 20, 12);
/** A minute, an hour and a day, milliseconds. */
const [MINUTE, HOUR, DAY] = [60_000, 3_600_000, 86_400_000];

/** The JSON output of a run on these sessions. */
async function report(sessions: Readonly<Record<string, readonly string[]>>): Promise<unknown> {
  const { status, out } = await runOn(projects(sessions), NOW, "--json");
  expect(status).toBe(0);
  return JSON.parse(out);
}

/** Lines of calls with these contexts, a minute apart, the last a minute before now. */
function live(contexts: readonly number[]): string[] {
  return calls(NOW - contexts.length * MINUTE, contexts).map((one) => line(one));
}

/** That many compactions, an hour apart, the first at the given time. */
function several(count: number, from: number, planted: { readonly trigger?: "auto" | "manual"; readonly before?: number; readonly summary?: number } = {}, after?: number): string[] {
  return Array.from({ length: count }, (_none, i) => compaction(from + i * HOUR, { id: `${String(from)}-${String(i)}`, ...planted }, after)).flat();
}

describe("the automatic trigger of a session", () => {
  it("is the standard one again once it has compacted under 500k, however far it went before", async () => {
    const old = [...calls(NOW - 14 * DAY, [590_000, 600_000]).map((one) => line(one)), markLine(NOW - 13 * DAY, { id: "wide", before: 600_000 })];
    const got = await report({ alpha: [...old, ...compaction(NOW - DAY, { id: "standard" }), ...live([199_000, 200_000])] });
    expect(got).toMatchObject({ sessions: [{ context: 200_000, callsToAuto: 167 }] });
  });

  it("just after a compaction, one at now included, before any call, there is nothing to gain", async () => {
    const got = await report({ alpha: [...live([209_000, 210_000]), markLine(NOW, { id: "just-now", trigger: "manual", before: 210_000 })] });
    expect(got).toMatchObject({ sessions: [{ context: 210_000, growth: 0, callsSinceCompaction: 0, saving: 0, advice: "keep" }] });
  });

  it("ignores a compaction after now", async () => {
    const got = await report({ alpha: [...live([199_000, 200_000]), markLine(NOW + 1000, { id: "later" })] });
    expect(got).toMatchObject({ sessions: [{ callsSinceCompaction: 2, callsToAuto: 167 }] });
  });

  it("is unknown past 500k since the last compaction, with no 5 recent ones past it to learn from", async () => {
    const got = await report({ alpha: [...compaction(NOW - DAY, { id: "standard" }), ...live([590_000, 600_000])] });
    expect(got).toMatchObject({ sessions: [{ context: 600_000, callsToAuto: null, advice: "unknown" }] });
  });
});

describe("what the constants are learned from", () => {
  it("no compaction older than the days asked, even in a transcript changed since", async () => {
    const got = await report({ alpha: [...several(6, NOW - 8 * DAY, { before: 300_000 }), ...live([100_000])] });
    expect(got).toMatchObject({ constants: { auto: { source: "default" }, after: { source: "default" } } });
  });

  it("those of the days asked, the first moment of them included", async () => {
    const got = await report({ alpha: several(5, NOW - 7 * DAY, { before: 300_000 }) });
    expect(got).toMatchObject({ constants: { auto: { value: 300_000, source: "learned", samples: 5 } } });
  });

  it("each compaction once, when a resumed session's transcript copies it", async () => {
    const copied = several(3, NOW - DAY, { before: 300_000 });
    expect(await report({ alpha: copied, beta: copied })).toMatchObject({ constants: { auto: { source: "default" }, cost: { source: "default" } } });
  });

  it("the summary's own size for the cost, not the whole context after it", async () => {
    const got = await report({ alpha: several(5, NOW - DAY, { summary: 10_000 }, 100_000) });
    // 0.05*367000 read + 5*10000 written, then the first call: 10 + 0.05*99990 + 5*1000
    expect(got).toMatchObject({ constants: { after: { value: 100_000, samples: 5 }, cost: { value: 78_359.5, source: "learned", samples: 5 } } });
  });

  it("automatic compactions only for the trigger, manual ones too for the rest", async () => {
    const got = await report({ alpha: [...several(5, NOW - 2 * DAY, { before: 300_000 }), ...several(5, NOW - DAY, { trigger: "manual", before: 210_000 })] });
    expect(got).toMatchObject({ constants: { auto: { value: 300_000, source: "learned", samples: 5 }, after: { samples: 10 } } });
  });

  it("no drop in context that Claude Code did not mark as a compaction", async () => {
    const got = await report({ alpha: calls(NOW - DAY, [300_000, 30_000, 300_000, 30_000, 300_000, 30_000, 300_000, 30_000, 300_000, 30_000]).map((one) => line(one)) });
    expect(got).toMatchObject({ constants: { auto: { source: "default" }, after: { source: "default" } } });
  });
});
