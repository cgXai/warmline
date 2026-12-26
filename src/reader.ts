/** Reads Claude Code's transcripts read-only, line by line, keeping only each call's time, model and usage counts. */
import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Usage } from "./prices.ts";
import { contextOf } from "./segment.ts";
import type { Call } from "./segment.ts";

/** How many bytes are read at a time. */
const CHUNK = 1 << 20;

/** A main-thread transcript: its session folder name, its path and when it last changed. */
export interface Transcript {
  /** The session folder's name (it can carry a project name: see --anonymise). */
  readonly folder: string;
  /** The file's path. */
  readonly path: string;
  /** When the file last changed, milliseconds since the epoch. */
  readonly modified: number;
}

/** One transcript's calls, and how many of its usage lines could not be used. */
export interface Reading {
  /** The calls, oldest first, each counted once. */
  readonly calls: readonly Call[];
  /** The lines that mention usage but do not parse, or carry an impossible time or count. */
  readonly malformed: number;
}

/** Whether a value is an object whose fields can be looked at. */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null;
}

/** A token count: zero when absent, NaN when it is not one. */
function countOf(value: unknown): number {
  const count = value ?? 0;
  return typeof count === "number" && count >= 0 ? count : NaN;
}

/** The main-thread transcripts under a projects folder: the .jsonl files directly inside its folders (subagents' lie deeper). */
export async function listTranscripts(projects: string): Promise<Transcript[]> {
  const found: Transcript[] = [];
  for (const folder of await readdir(projects, { withFileTypes: true })) {
    if (!folder.isDirectory()) continue;
    for (const file of await readdir(join(projects, folder.name), { withFileTypes: true })) {
      if (!file.isFile() || !file.name.endsWith(".jsonl")) continue;
      const path = join(projects, folder.name, file.name);
      found.push({ folder: folder.name, path, modified: (await stat(path)).mtimeMs });
    }
  }
  return found;
}

/** A call with its message id, which counts it once: Claude Code writes one line per content block, all with the call's id. */
export interface Entry {
  /** The message id, whatever the line holds there. */
  readonly id: unknown;
  /** The call. */
  readonly call: Call;
}

/** Keeps a parsed line's call fields and message id only; undefined when it is not a main-thread call, "malformed" when its time or counts are impossible. */
export function entryOf(line: unknown): Entry | "malformed" | undefined {
  if (!isRecord(line) || line["type"] !== "assistant" || line["isSidechain"] === true) return undefined;
  const message = line["message"];
  if (!isRecord(message) || !isRecord(message["usage"]) || message["model"] === "<synthetic>") return undefined;
  const [model, raw] = [message["model"], message["usage"]];
  const split = isRecord(raw["cache_creation"]) ? raw["cache_creation"] : {};
  const cacheWrite1h = countOf(split["ephemeral_1h_input_tokens"]);
  const usage: Usage = {
    input: countOf(raw["input_tokens"]),
    cacheRead: countOf(raw["cache_read_input_tokens"]),
    // Older lines carry the total alone, or with its 1-hour part: the rest is 5-minute writes.
    cacheWrite5m: countOf(split["ephemeral_5m_input_tokens"] ?? countOf(raw["cache_creation_input_tokens"]) - cacheWrite1h),
    cacheWrite1h,
    output: countOf(raw["output_tokens"]),
  };
  const at = Date.parse(String(line["timestamp"]));
  const usable = [at, usage.input, usage.cacheRead, usage.cacheWrite5m, usage.cacheWrite1h, usage.output].every((value) => Number.isFinite(value));
  return usable && typeof model === "string" ? { id: message["id"], call: { at, model, usage } } : "malformed";
}

/** A call's tokens, all of them: of two copies of a call, the one with the most is the whole one. */
function tokensOf(call: Call): number {
  return contextOf(call) + call.usage.output;
}

/** A line parsed, or undefined when it is not JSON. */
function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Reads one transcript as a stream, counting each message id once. */
export async function readCalls(path: string): Promise<Reading> {
  const calls = new Map<unknown, Call>();
  let malformed = 0;
  const take = (text: string): void => {
    // A line without the word holds no call: most of a transcript's bytes are never parsed.
    if (!text.includes('"usage"')) return;
    const line = parsed(text);
    const entry = line === undefined ? "malformed" : entryOf(line);
    if (entry === "malformed") malformed += 1;
    if (entry === undefined || entry === "malformed") return;
    const { call } = entry;
    const id = entry.id ?? Symbol("no id");
    const known = calls.get(id);
    if (known === undefined || tokensOf(call) > tokensOf(known)) calls.set(id, call);
  };
  let rest = "";
  for await (const chunk of createReadStream(path, { encoding: "utf8", highWaterMark: CHUNK })) {
    const text = rest + String(chunk);
    const end = text.lastIndexOf("\n") + 1;
    text.slice(0, end).split("\n").forEach(take);
    rest = text.slice(end);
  }
  take(rest);
  return { calls: [...calls.values()].sort((left, right) => left.at - right.at), malformed };
}
