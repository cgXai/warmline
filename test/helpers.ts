/** Synthetic transcripts: usage-only assistant lines, never copied from a real transcript. */
import { mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished } from "vitest";
import { run } from "../src/cli/run.ts";
import type { Call } from "../src/segment.ts";

/** Close to a number, within half a unit of that decimal place. */
export function near(value: number, places = 0): unknown {
  return expect.closeTo(value, places);
}

/** A call with a given context, all of it read from the cache but a small uncached part. */
export function call(at: number, ctx: number, model = "claude-opus-5-6", output = 1000): Call {
  return { at, model, usage: { input: 10, cacheRead: ctx - 10, cacheWrite5m: 0, cacheWrite1h: 0, output } };
}

/** Calls one minute apart with the given contexts, starting at t0. */
export function calls(t0: number, ctxs: readonly number[], model = "claude-opus-5-6"): Call[] {
  return ctxs.map((ctx, i) => call(t0 + i * 60_000, ctx, model));
}

/** One assistant line as Claude Code writes it, with a planted content string and the fields the advisor must ignore. */
export function line(made: Call, content = "synthetic", id?: string): string {
  return JSON.stringify({
    type: "assistant",
    timestamp: new Date(made.at).toISOString(),
    cwd: "/synthetic/cwd",
    sessionId: "00000000-0000-0000-0000-000000000000",
    message: {
      id,
      model: made.model,
      role: "assistant",
      content: [{ type: "text", text: content }],
      usage: {
        input_tokens: made.usage.input,
        cache_read_input_tokens: made.usage.cacheRead,
        cache_creation_input_tokens: made.usage.cacheWrite5m + made.usage.cacheWrite1h,
        cache_creation: { ephemeral_5m_input_tokens: made.usage.cacheWrite5m, ephemeral_1h_input_tokens: made.usage.cacheWrite1h },
        output_tokens: made.usage.output,
      },
    },
  });
}

/** A user line, which carries no usage. */
export function userLine(content = "synthetic"): string {
  return JSON.stringify({ type: "user", timestamp: "2026-01-01T00:00:00.000Z", message: { role: "user", content } });
}

/** When every synthetic transcript last changed: a fixed time, so that no test depends on the machine's clock, and no earlier than any test's own clock, so that all are recent. */
const CHANGED = new Date(Date.UTC(2026, 0, 20, 12));

/** Writes a synthetic transcript, last changed at that fixed time. */
export function write(path: string, text: string): void {
  writeFileSync(path, text);
  utimesSync(path, CHANGED, CHANGED);
}

/** A fresh temporary folder, removed when the test that asked for it ends, passed or failed. */
export function temporary(): string {
  const root = mkdtempSync(join(tmpdir(), "warmline-test-"));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  return root;
}

/** A fresh projects folder holding the given session folders, each with one transcript of the given lines. */
export function projects(sessions: Readonly<Record<string, readonly string[]>>): string {
  const root = temporary();
  for (const [folder, lines] of Object.entries(sessions)) {
    mkdirSync(join(root, folder), { recursive: true });
    write(join(root, folder, "session.jsonl"), lines.map((text) => text + "\n").join(""));
  }
  return root;
}

/** What a run gave: its exit status and everything it printed. */
export interface Printed {
  /** The exit status. */
  readonly status: number;
  /** Standard output. */
  readonly out: string;
  /** Standard error. */
  readonly err: string;
}

/** Runs the command on a projects folder at a given time, with no config file, and gathers what it prints. */
export async function runOn(root: string, now: number, ...argv: string[]): Promise<Printed> {
  return runConfigured(root, now, join(root, "no-config.json"), ...argv);
}

/** The same, with that config file. */
export async function runConfigured(root: string, now: number, config: string, ...argv: string[]): Promise<Printed> {
  let [out, err] = ["", ""];
  const status = await run(argv, {
    now,
    projects: root,
    config,
    out: (text) => {
      out += text;
    },
    err: (text) => {
      err += text;
    },
  });
  return { status, out, err };
}

/** Every file under a folder, by path, leaving out the given names. */
export function files(root: string, skip: readonly string[] = []): string[] {
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => !skip.includes(entry.name))
    .flatMap((entry) => (entry.isDirectory() ? files(join(root, entry.name), skip) : [join(root, entry.name)]));
}

/** What a compaction mark says, as the tests plant it. */
export interface Planted {
  /** Its id. */
  readonly id: string;
  /** What started it. */
  readonly trigger?: "auto" | "manual";
  /** The context before it. */
  readonly before?: number;
  /** Claude Code's own size after it. */
  readonly summary?: number | undefined;
}

/** The mark Claude Code writes in a transcript at a compaction, with a planted string in the fields the advisor must ignore. */
export function markLine(at: number, { id, trigger = "auto", before = 367_000, summary = 37_000 }: Planted, content = "synthetic"): string {
  return JSON.stringify({ type: "system", subtype: "compact_boundary", uuid: id, timestamp: new Date(at).toISOString(), content, compactMetadata: { trigger, preTokens: before, postTokens: summary, note: content } });
}

/** A compaction as a transcript shows it: the last call before, the mark, and a minute later the first call after. */
export function compaction(at: number, planted: Planted, after = 99_000): string[] {
  return [line(call(at - 60_000, planted.before ?? 367_000)), markLine(at, planted), line(call(at + 60_000, after))];
}
