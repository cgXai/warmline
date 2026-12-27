import { chmodSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { run } from "../src/cli/run.ts";
import { calls, compaction, line, near, projects, runOn } from "./helpers.ts";

/** The clock of these tests. */
const NOW = Date.UTC(2026, 0, 1, 12);
/** A minute, milliseconds. */
const MINUTE = 60_000;

/** A session's lines: the given contexts one minute apart, the last one a minute before now. */
function session(ctxs: readonly number[], model?: string): string[] {
  return calls(NOW - ctxs.length * MINUTE, ctxs, model).map((one) => line(one));
}

/** That many automatic compactions from this context, an hour apart, the last an hour before now. */
function compacted(count: number, before: number): string[] {
  return Array.from({ length: count }, (_none, i) => compaction(NOW - (i + 1) * 60 * MINUTE, { id: String(i), before })).flat();
}

/** Three sessions: one worth compacting, one small, one past 500k whose trigger is unknown. */
const THREE = {
  "project-small": session([100_000, 101_000]),
  "project-large": session([319_000, 319_500, 320_000]),
  "project-wide": session([590_000, 600_000]),
};

/** What the JSON output holds, as far as these tests read it. */
interface Report {
  /** One entry per session. */
  readonly sessions: readonly { readonly session: string; readonly advice: string; readonly context: number; readonly saving: number | null }[];
  /** What was read. */
  readonly read: { readonly transcripts: number; readonly days: number };
  /** The unusable usage lines. */
  readonly malformed: number;
}

/** Whether a parsed output is a report: these tests check its rows. */
function isReport(value: unknown): value is Report {
  return typeof value === "object" && value !== null && "sessions" in value && "read" in value;
}

/**
 * The JSON report of a run that must succeed.
 * @throws {Error} when the output is no report
 */
async function report(root: string, ...flags: string[]): Promise<Report> {
  const { status, out } = await runOn(root, NOW, "--json", ...flags);
  expect(status).toBe(0);
  const parsed: unknown = JSON.parse(out);
  if (!isReport(parsed)) throw new Error("not a report");
  return parsed;
}

describe("the table", () => {
  it("shows each session, largest context first, labelled as estimates (golden)", async () => {
    const { status, out, err } = await runOn(projects(THREE), NOW, "--floor", "300000");
    expect(err).toBe("");
    expect(status).toBe(0);
    expect(out).toBe(`Read: 3 transcripts, those changed in the last 7 days; the constants are learned from their compactions of those days.

| session | context (k) | growth/call (k) | calls since compaction | calls to auto | saving (M, ESTIMATE) | best context (k, ESTIMATE) | advice |
|---|---|---|---|---|---|---|---|
| project-wide | 600 | 10.00 | 2 | - | - | - | unknown |
| project-large | 320 | 0.50 | 3 | 94 | 0.46 | 156-184 | compact now (1.3 x the compactions) |
| project-small | 101 | 1.00 | 2 | 266 | -0.34 | 179-218 | keep |

Tokens only: what a compaction loses is not counted, and following this advice means more compactions.
ESTIMATE: saving = price factor x (calls to auto x (cache-read ratio x (context - after) / 2 - (cost + cache-read ratio x auto) x growth / (auto - after)) + cache-read ratio x (auto - context)), in input tokens of Claude Opus 5.6.
ESTIMATE: best context = after + square root of (2 x (cost + cache-read ratio x after) x growth / cache-read ratio), at most auto. A range: the summary's length is not measured; the advice waits for the higher end.
Prices: https://platform.claude.com/docs/en/about-claude/pricing, read 2026-12-26.
Constants: auto 367k (default, 628 compactions); auto past 500k unknown (0 compactions); after 100k (default, 627 compactions); cost 150k to 344k (default, 627 compactions).
Defaults: one user's medians over 7 days, measured 2026-12-26, for a user with no history yet: not universal.
unknown: the automatic trigger past 500k was not learned (it takes 5 compactions), or the model has no price in the table.
`);
  });

  it("gives no early advice by default, and says how to ask for it", async () => {
    const { out } = await runOn(projects(THREE), NOW);
    expect(out).toContain("| project-large | 320 | 0.50 | 3 | 94 | 0.46 | 156-184 | keep |\n");
    expect(out).toContain("\nNo early advice by default: the sessions compact by themselves. --floor TOKENS asks for it from that context on, --floor 0 from the best context.\n");
    expect((await runOn(projects(THREE), NOW, "--floor", "0")).out).not.toContain("No early advice");
    expect(await report(projects(THREE))).toMatchObject({ sessions: [{ advice: "unknown", floor: null }, { advice: "keep", floor: null }, { advice: "keep", floor: null }] });
  });

  it("says so when no session is active", async () => {
    const { status, out } = await runOn(projects({}), NOW);
    expect(status).toBe(0);
    expect(out).toContain("No session made a call in the last hour.\n");
    expect((await runOn(projects(THREE), NOW)).out).not.toContain("No session");
  });

  it("counts the usage lines it could not use, when there are any", async () => {
    const { out } = await runOn(projects({ alpha: [...session([100_000]), '{"usage"', '{"usage"'] }), NOW);
    expect(out).toContain("Skipped: 2 malformed lines.\n");
  });
});

describe("the JSON", () => {
  it("holds the same fields, the constants with their sources, and the estimate label (golden)", async () => {
    const { status, out } = await runOn(projects(THREE), NOW, "--json", "--floor", "300000");
    expect(status).toBe(0);
    expect(out.endsWith("}\n")).toBe(true);
    expect(JSON.parse(out)).toStrictEqual({
      estimate: true,
      formula: "saving = price factor x (calls to auto x (cache-read ratio x (context - after) / 2 - (cost + cache-read ratio x auto) x growth / (auto - after)) + cache-read ratio x (auto - context)), in input tokens of Claude Opus 5.6",
      bestContext: "best context = after + square root of (2 x (cost + cache-read ratio x after) x growth / cache-read ratio), at most auto",
      note: "Tokens only: what a compaction loses is not counted, and following this advice means more compactions.",
      prices: { url: "https://platform.claude.com/docs/en/about-claude/pricing", read: "2026-12-26" },
      constants: {
        auto: { value: 367_000, source: "default", samples: 628 },
        auto1m: { value: null, source: "unknown", samples: 0 },
        after: { value: 100_000, source: "default", samples: 627 },
        cost: { value: 344_000, source: "default", samples: 627 },
        costLow: { value: 150_000, source: "default", samples: 627 },
      },
      read: { transcripts: 3, days: 7 },
      malformed: 0,
      sessions: [
        { session: "project-wide", context: 600_000, growth: 10_000, callsSinceCompaction: 2, callsToAuto: null, saving: null, best: null, advice: "unknown", timesCompactions: null, floor: 300_000 },
        { session: "project-large", context: 320_000, growth: 500, callsSinceCompaction: 3, callsToAuto: 94, saving: near(455_565.54, 2), best: { low: near(155_677.64, 2), high: near(183_546.39, 2) }, advice: "compact now", timesCompactions: near(1.335, 9), floor: 300_000 },
        { session: "project-small", context: 101_000, growth: 1000, callsSinceCompaction: 2, callsToAuto: 266, saving: near(-341_042.88, 2), best: { low: near(178_740.08, 2), high: near(218_152.44, 2) }, advice: "keep", timesCompactions: null, floor: 300_000 },
      ],
    });
  });

  it("gives the constants learned from this user's compactions", async () => {
    // Six compactions at 300k; each costs 5*37000 for the summary, and nothing else: the call after only reads the cache
    const root = projects({ alpha: compacted(6, 300_000) });
    const { out } = await runOn(root, NOW, "--json");
    expect(JSON.parse(out)).toMatchObject({
      constants: {
        auto: { value: 300_000, source: "learned", samples: 6 },
        auto1m: { value: null, source: "unknown", samples: 0 },
        after: { value: 99_000, source: "learned", samples: 6 },
        cost: { value: 185_000, source: "learned", samples: 6 },
        costLow: { value: 0, source: "learned", samples: 6 },
      },
    });
  });

  it("learns the trigger past 500k, and then advises there", async () => {
    const lines = [...compacted(5, 800_000), ...session([795_000, 800_000])];
    const { out } = await runOn(projects({ alpha: lines }), NOW, "--json");
    expect(JSON.parse(out)).toMatchObject({ constants: { auto1m: { value: 800_000, source: "learned", samples: 5 } }, sessions: [{ advice: "keep", callsToAuto: 0 }] });
    expect((await runOn(projects({ alpha: lines }), NOW)).out).toContain("auto past 500k 800k (learned, 5 compactions)");
  });
});

describe("which sessions", () => {
  it("only those with a call in the last hour, the hour's edge included", async () => {
    const at = (time: number): string[] => calls(time, [100_000]).map((one) => line(one));
    const root = projects({ edge: at(NOW - 60 * MINUTE), old: at(NOW - 60 * MINUTE - 1), empty: [] });
    expect((await report(root)).sessions.map((row) => row.session)).toEqual(["edge"]);
  });

  it("ignores the calls after now, and counts one at now", async () => {
    const root = projects({ alpha: calls(NOW - MINUTE, [100_000, 101_000, 150_000]).map((one) => line(one)) });
    expect((await report(root)).sessions[0]?.context).toBe(101_000);
  });

  it("tells apart the transcripts of one folder, the larger first", async () => {
    const root = projects({ alpha: session([100_000]) });
    writeFileSync(join(root, "alpha", "zeta.jsonl"), session([120_000]).join("\n"));
    writeFileSync(join(root, "alpha", "eta.jsonl"), session([110_000]).join("\n"));
    expect((await report(root)).sessions.map((row) => [row.session, row.context])).toEqual([["alpha", 120_000], ["alpha (2)", 110_000], ["alpha (3)", 100_000]]);
  });

  it("says unknown for a model with no published price", async () => {
    expect((await report(projects({ alpha: session([198_000, 200_000], "claude-next-9") }))).sessions[0]).toMatchObject({ advice: "unknown", saving: null });
  });

  it("scales the saving by the model's own price", async () => {
    expect((await report(projects({ alpha: session([199_000, 200_000], "claude-sonnet-5-6") }))).sessions[0]?.saving).toBeCloseTo(99_605.81, 2);
  });

  it("prices Haiku 5.5 by the live context: over 100,000 tokens", async () => {
    // factor 0.5/4, ratio 0.1: 0.125 * (167 * (0.1*100000/2 - (344000 + 36700)*1000/267000) + 16700)
    expect((await report(projects({ alpha: session([199_000, 200_000], "claude-haiku-5-5") }))).sessions[0]?.saving).toBeCloseTo(76_698.03, 2);
  });

  it("reads only the transcripts changed in the last 7 days, or --learn-days", async () => {
    const root = projects({ alpha: session([100_000]) });
    const path = join(root, "alpha", "session.jsonl");
    const days = (count: number): Date => new Date(NOW - count * 86_400_000);
    utimesSync(path, days(7), days(7));
    expect((await report(root)).sessions).toHaveLength(1);
    utimesSync(path, days(8), days(8));
    expect((await report(root)).sessions).toHaveLength(0);
    expect((await report(root, "--learn-days", "8")).sessions).toHaveLength(1);
    expect((await report(root)).read).toEqual({ transcripts: 0, days: 7 });
    expect((await report(root, "--learn-days", "8")).read).toEqual({ transcripts: 1, days: 8 });
    expect((await runOn(root, NOW, "--learn-days", "8")).out).toContain("Read: 1 transcripts, those changed in the last 8 days;");
  });
});

describe("the flags", () => {
  it("--now sets the clock, in seconds; --projects the folder", async () => {
    const root = projects(THREE);
    expect((await report(root, "--now", String(NOW / 1000 + 7200))).sessions).toEqual([]);
    const { status, out } = await runOn(join(tmpdir(), "warmline-no-such-folder"), 0, "--projects", root, "--now", String(NOW / 1000));
    expect(status).toBe(0);
    expect(out).toContain("| project-large | 320 |");
  });

  it("--ended, repeatable, turns compact now into clear at next boundary for the session it names", async () => {
    const root = projects({ alpha: session([321_500, 322_000]), beta: session([320_500, 321_000]), gamma: session([319_500, 320_000]) });
    const got = await report(root, "--floor", "0", "--ended", "alpha", "--ended", "gamma");
    expect(got.sessions.map((row) => row.advice)).toEqual(["clear at next boundary", "compact now", "clear at next boundary"]);
  });

  it("--ended naming no active session is counted without the name: two unmatched and one matched, so that counting the wrong ones shows", async () => {
    const { status, err } = await runOn(projects(THREE), NOW, "--ended", "nobody", "--ended", "project-large", "--ended", "no-one");
    expect(status).toBe(0);
    expect(err).toBe("warmline: --ended names that match no active session: 2\n");
  });

  it("--ended works without a floor, for the session it names alone", async () => {
    const root = projects({ alpha: session([321_500, 322_000]), beta: session([320_500, 321_000]) });
    expect((await report(root, "--ended", "alpha")).sessions.map((row) => row.advice)).toEqual(["clear at next boundary", "keep"]);
  });

  it("--min and --floor move the thresholds, in tokens", async () => {
    // 0.2M saved; best context 218k
    const root = projects({ alpha: session([319_000, 320_000]) });
    expect((await report(root, "--floor", "0", "--min", "197065")).sessions[0]?.advice).toBe("compact now");
    expect((await report(root, "--floor", "0", "--min", "197066")).sessions[0]?.advice).toBe("keep");
    expect((await report(root, "--floor", "320000")).sessions[0]?.advice).toBe("compact now");
    expect((await report(root, "--floor", "320001")).sessions[0]?.advice).toBe("keep");
  });

  it("--help prints the usage", async () => {
    const { status, out } = await runOn(join(tmpdir(), "warmline-no-such-folder"), NOW, "--help");
    expect(status).toBe(0);
    expect(out).toBe(`Usage: warmline [--projects DIR] [--now EPOCH_SECONDS] [--ended SESSION]... [--min TOKENS]
                [--floor off|TOKENS|PERCENT%] [--learn-days DAYS] [--anonymise] [--json] [--help]
Estimates, for each Claude Code session with a call in the last hour, whether compacting it now would save tokens.
It reads the transcripts in ~/.claude/projects (or DIR) and its settings in ~/.config/warmline/config.json, and writes nothing.
`);
  });

  it.each([[["--nope"]], [["extra"]], [["--now", "soon"]], [["--min", ""]], [["--min", " "]], [["--floor=-1"]], [["--floor", ""]], [["--floor", "low"]], [["--floor", "101%"]], [["--learn-days", "Infinity"]]])("bad usage %j exits 64 with the usage", async (flags) => {
    const { status, out, err } = await runOn(projects({}), NOW, ...flags);
    expect(status).toBe(64);
    expect(out).toBe("");
    expect(err).toMatch(/^warmline: .+\nUsage: warmline /);
  });

  it("names the flag whose value is no number", async () => {
    expect((await runOn(projects({}), NOW, "--min", "lots")).err).toContain("warmline: --min takes a number, 0 or more\n");
    expect((await runOn(projects({}), NOW, "--floor", "low")).err).toContain('warmline: --floor takes "off", a number of tokens, or a percentage up to "100%"\n');
  });
});

describe("unreadable input", () => {
  it("does not take any other failure for one", async () => {
    const io = { now: NOW, projects: projects({}), config: join(tmpdir(), "warmline-no-such-config.json"), out: (): never => { throw new Error("closed pipe"); }, err: (): void => undefined };
    await expect(run([], io)).rejects.toThrow("closed pipe");
  });

  it("exits 2 and names the missing folder", async () => {
    const root = join(tmpdir(), "warmline-no-such-folder");
    expect(await runOn(root, NOW)).toEqual({ status: 2, out: "", err: `warmline: cannot read ${root} (ENOENT)\n` });
  });

  it("exits 2 and names the transcript it cannot open", async () => {
    const root = projects({ alpha: session([100_000]) });
    const path = join(root, "alpha", "session.jsonl");
    chmodSync(path, 0o000);
    expect(await runOn(root, NOW)).toEqual({ status: 2, out: "", err: `warmline: cannot read ${path} (EACCES)\n` });
  });
});
