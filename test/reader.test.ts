import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { entryOf, listTranscripts, markOf, readCalls } from "../src/reader.ts";
import type { Call } from "../src/segment.ts";
import { call, calls, line, markLine, projects, userLine } from "./helpers.ts";

/** When the synthetic calls start. */
const T0 = Date.UTC(2026, 0, 1);

/** What a parsed line gives, without its id. */
function callOf(value: unknown): Call | "malformed" | undefined {
  const entry = entryOf(value);
  return typeof entry === "object" ? entry.call : entry;
}

/** The path of a one-session projects folder's transcript. */
function transcript(lines: readonly string[]): string {
  return join(projects({ alpha: lines }), "alpha", "session.jsonl");
}

/** An assistant line with the given usage object, model and extra fields. */
function raw(usage: unknown, extra: Readonly<Record<string, unknown>> = {}, model: unknown = "m"): unknown {
  return { type: "assistant", timestamp: "2026-01-01T00:00:00.000Z", message: { model, usage }, ...extra };
}

describe("one parsed line", () => {
  it("keeps the time, the model and the counts, and nothing else", () => {
    const made = { at: T0, model: "claude-opus-5-6", usage: { input: 1, cacheRead: 2, cacheWrite5m: 3, cacheWrite1h: 4, output: 5 } };
    expect(callOf(JSON.parse(line(made, "content the advisor must drop")))).toStrictEqual(made);
  });

  it("gives the message id beside the call", () => {
    expect(entryOf(JSON.parse(line(call(T0, 5000), "x", "msg-1")))).toStrictEqual({ id: "msg-1", call: call(T0, 5000) });
  });

  it("counts a cache write without its split as a 5-minute one", () => {
    expect(callOf(raw({ input_tokens: 1, cache_creation_input_tokens: 30 }))).toMatchObject({ usage: { cacheWrite5m: 30, cacheWrite1h: 0 } });
    expect(callOf(raw({ cache_creation_input_tokens: 30, cache_creation: { ephemeral_1h_input_tokens: 10 } }))).toMatchObject({ usage: { cacheWrite5m: 20, cacheWrite1h: 10 } });
  });

  it("takes the 5-minute writes from the split when it is there, whatever the total says", () => {
    expect(entryOf(raw({ cache_creation_input_tokens: 99, cache_creation: { ephemeral_5m_input_tokens: 3 } }))).toMatchObject({ call: { usage: { cacheWrite5m: 3 } } });
  });

  it("reads an absent or null count as zero", () => {
    expect(callOf(raw({ input_tokens: null, output_tokens: 7 }))).toEqual({ at: T0, model: "m", usage: { input: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0, output: 7 } });
  });

  it.each([
    ["null", null],
    ["a string", "assistant"],
    ["a user line", { type: "user", timestamp: "2026-01-01T00:00:00.000Z", message: { model: "m", usage: {} } }],
    ["no message", { type: "assistant" }],
    ["a null message", { type: "assistant", message: null }],
    ["no usage", { type: "assistant", message: { model: "m" } }],
    ["a subagent's call", raw({ input_tokens: 1 }, { isSidechain: true })],
    ["Claude Code's own synthetic message, not a call", raw({ input_tokens: 0 }, {}, "<synthetic>")],
  ])("is no call: %s", (_name, value) => {
    expect(callOf(value)).toBeUndefined();
  });

  it("keeps a main-thread line that says so", () => {
    expect(callOf(raw({ input_tokens: 1 }, { isSidechain: false }))).toMatchObject({ at: T0 });
  });

  it.each([
    ["a negative count", raw({ input_tokens: -1 })],
    ["a count that is no number", raw({ output_tokens: "7" })],
    ["an infinite count", raw({ cache_read_input_tokens: Infinity })],
    ["a time that is no date", raw({ input_tokens: 1 }, { timestamp: "yesterday" })],
    ["no time", raw({ input_tokens: 1 }, { timestamp: undefined })],
    ["no model", raw({ input_tokens: 1 }, {}, null)],
  ])("is malformed: %s", (_name, value) => {
    expect(callOf(value)).toBe("malformed");
  });
});

describe("one parsed compaction mark", () => {
  /** A mark's line with these sizes and extra fields. */
  const made = (held: unknown, extra: Readonly<Record<string, unknown>> = {}): unknown => ({ type: "system", subtype: "compact_boundary", uuid: "a", timestamp: "2026-01-01T00:00:00.000Z", compactMetadata: held, ...extra });
  const sizes = { trigger: "auto", preTokens: 367_000, postTokens: 37_000 };

  it("keeps its id, time, kind and sizes, and nothing else", () => {
    expect(markOf(JSON.parse(markLine(T0, { id: "a" }, "content the advisor must drop")))).toStrictEqual({ id: "a", at: T0, auto: true, before: 367_000, summary: 37_000 });
    expect(markOf(made({ ...sizes, trigger: "manual" }))).toMatchObject({ auto: false });
  });

  it("may lack the size after", () => {
    expect(markOf(made({ trigger: "auto", preTokens: 1 }))).toStrictEqual({ id: "a", at: T0, auto: true, before: 1, summary: undefined });
  });

  it("is its own when it has no id", () => {
    const [one, two] = [markOf(made(sizes, { uuid: undefined })), markOf(made(sizes, { uuid: undefined }))];
    expect(one).toMatchObject({ before: 367_000 });
    expect(typeof one === "object" && typeof two === "object" && one.id === two.id).toBe(false);
  });

  it.each([
    ["null", null],
    ["another type", made(sizes, { type: "user" })],
    ["another system line", made(sizes, { subtype: "other" })],
    ["a subagent's", made(sizes, { isSidechain: true })],
  ])("is none: %s", (_name, value) => {
    expect(markOf(value)).toBeUndefined();
  });

  it.each([
    ["no sizes", made(undefined)],
    ["no size before", made({ trigger: "auto", postTokens: 1 })],
    ["an impossible size before", made({ ...sizes, preTokens: -1 })],
    ["an impossible size after", made({ ...sizes, postTokens: "7" })],
    ["another kind", made({ ...sizes, trigger: "other" })],
    ["a time that is no date", made(sizes, { timestamp: "yesterday" })],
  ])("is malformed: %s", (_name, value) => {
    expect(markOf(value)).toBe("malformed");
  });
});

describe("one transcript", () => {
  it("gives its calls, passing over the lines that are none", async () => {
    const made = calls(T0, [100_000, 110_000]);
    expect(await readCalls(transcript([userLine(), ...made.map((one) => line(one)), userLine()]))).toStrictEqual({ calls: made, marks: [], malformed: 0 });
  });

  it("gives its compaction marks, and counts the ones it cannot use", async () => {
    const [good, bad] = [markLine(T0, { id: "a" }), markLine(T0, { id: "b", before: -1 })];
    const marks = [{ id: "a", at: T0, auto: true, before: 367_000, summary: 37_000 }];
    expect(await readCalls(transcript([line(call(T0, 5000)), good, bad, good.slice(0, -5)]))).toEqual({ calls: [call(T0, 5000)], marks, malformed: 2 });
  });

  it("reads a last line with no newline, and an empty file", async () => {
    const root = mkdtempSync(join(tmpdir(), "warmline-test-"));
    writeFileSync(join(root, "open.jsonl"), line(call(T0, 5000)));
    writeFileSync(join(root, "empty.jsonl"), "");
    expect((await readCalls(join(root, "open.jsonl"))).calls).toHaveLength(1);
    expect(await readCalls(join(root, "empty.jsonl"))).toEqual({ calls: [], marks: [], malformed: 0 });
  });

  it("counts a message once, however many lines repeat its id", async () => {
    const [first, second] = [call(T0, 100_000), call(T0 + 60_000, 110_000)];
    expect(await readCalls(transcript([line(first, "x", "a"), line(first, "y", "a"), line(second, "x", "b"), line(first, "z", "a")]))).toEqual({ calls: [first, second], marks: [], malformed: 0 });
  });

  it("knows a repeated id whose characters fall across two chunks of the file", async () => {
    // 3-byte characters, long enough to cross several 64 KiB boundaries, which cannot all fall between two characters.
    const [made, id] = [call(T0, 100_000), "€".repeat(60_000)];
    expect((await readCalls(transcript([line(made, "x", id), line(made, "y", id)]))).calls).toEqual([made]);
  });

  it("keeps the copy with the most tokens, whichever comes first (a resumed session can hold a zeroed copy)", async () => {
    const [full, zeroed] = [call(T0, 100_000), { ...call(T0, 10), usage: { input: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0, output: 0 } }];
    expect((await readCalls(transcript([line(zeroed, "x", "a"), line(full, "x", "a")]))).calls).toEqual([full]);
    expect((await readCalls(transcript([line(full, "x", "a"), line(zeroed, "x", "a")]))).calls).toEqual([full]);
    const longer = call(T0, 100_000, "claude-opus-5-6", 2000);
    expect((await readCalls(transcript([line(full, "x", "a"), line(longer, "x", "a")]))).calls).toEqual([longer]);
  });

  it("keeps the first of two equal copies", async () => {
    const [first, later] = [call(T0, 100_000), call(T0 + 5000, 100_000)];
    expect((await readCalls(transcript([line(first, "x", "a"), line(later, "x", "a")]))).calls).toEqual([first]);
  });

  it("counts every line that carries no id", async () => {
    expect((await readCalls(transcript([line(call(T0, 5000)), line(call(T0, 5000))]))).calls).toHaveLength(2);
  });

  it("puts the calls in time order", async () => {
    const [first, second] = [call(T0, 100_000), call(T0 + 60_000, 110_000)];
    expect((await readCalls(transcript([line(second), line(first)]))).calls).toEqual([first, second]);
  });

  it("skips and counts the usage lines it cannot use, and passes over broken lines with no usage", async () => {
    const good = call(T0, 100_000);
    const cut = line(good).slice(0, -5);
    const bad = JSON.stringify(raw({ input_tokens: -1 }));
    expect(await readCalls(transcript([cut, line(good), bad, "{ not json", ""]))).toEqual({ calls: [good], marks: [], malformed: 2 });
  });

  it("streams a 50 MB transcript, characters split between chunks included", async () => {
    const made = calls(T0, [100_000, 110_000, 120_000]);
    const filler = userLine("é€".repeat(1_250_000)); // 6.25 MB, in odd-sized characters
    const lines = [...Array.from({ length: 7 }, () => filler), ...made.map((one) => line(one, "é€".repeat(400_000)))];
    expect(await readCalls(transcript(lines))).toEqual({ calls: made, marks: [], malformed: 0 });
  });

  it("fails on a file it cannot open", async () => {
    await expect(readCalls(join(projects({}), "missing"))).rejects.toThrow("ENOENT");
  });
});

describe("the transcripts of a projects folder", () => {
  it("are the .jsonl files directly inside its folders: no subagent's, no other file, no folder", async () => {
    const root = projects({ beta: [], alpha: [] });
    writeFileSync(join(root, "alpha", "notes.txt"), "");
    writeFileSync(join(root, "stray.jsonl"), "");
    mkdirSync(join(root, "alpha", "folder.jsonl"));
    mkdirSync(join(root, "alpha", "session", "subagents"), { recursive: true });
    writeFileSync(join(root, "alpha", "session", "subagents", "agent.jsonl"), "");
    writeFileSync(join(root, "alpha", "another.jsonl"), "");
    const found = await listTranscripts(root);
    // In the names' order, on every system: which copy of a call or which of two equal sessions comes first rests on it.
    expect(found.map(({ folder, path }) => ({ folder, path }))).toEqual([
      { folder: "alpha", path: join(root, "alpha", "another.jsonl") },
      { folder: "alpha", path: join(root, "alpha", "session.jsonl") },
      { folder: "beta", path: join(root, "beta", "session.jsonl") },
    ]);
  });

  it("carry the time they last changed", async () => {
    const root = projects({ alpha: [] });
    const { utimesSync } = await import("node:fs");
    utimesSync(join(root, "alpha", "session.jsonl"), 1000, 1234);
    expect((await listTranscripts(root))[0]?.modified).toBe(1_234_000);
  });

  it("fail when the folder is missing", async () => {
    await expect(listTranscripts(join(projects({}), "missing"))).rejects.toThrow("ENOENT");
  });
});
