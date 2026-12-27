/** The command line: parses the flags, reads the transcripts, prints the table or the JSON. */

import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { ConfigError, FORMS, OFF, floorFor, floorOf, isOff, parseConfig } from "../config.ts";
import type { Floor, Floors } from "../config.ts";
import { codeOf, messageOf } from "../errors.ts";
import { MIN, advise, triggerOf } from "../model.ts";
import type { Advice, Best, Constants } from "../model.ts";
import { PRICE_SOURCE, factorOf, priceOf } from "../prices.ts";
import { listTranscripts, readCalls } from "../reader.ts";
import { compactionsOf, contextOf, isWindow1m, learn, segmentOf, sinceLast } from "../segment.ts";
import type { Call, Compaction, Segment } from "../segment.ts";

/** What the command needs from the outside world, so that every test controls it. */
export interface Io {
  /** The clock, milliseconds since the epoch. */
  readonly now: number;
  /** The default projects folder. */
  readonly projects: string;
  /** The user's config file, there or not. */
  readonly config: string;
  /** Writes to standard output. */
  readonly out: (text: string) => void;
  /** Writes to standard error. */
  readonly err: (text: string) => void;
}

/** The usage text. */
const USAGE = `Usage: warmline [--projects DIR] [--now EPOCH_SECONDS] [--ended SESSION]... [--min TOKENS]
                [--floor off|TOKENS|PERCENT%] [--learn-days DAYS] [--anonymise] [--json] [--help]
Estimates, for each Claude Code session with a call in the last hour, whether compacting it now would save tokens.
It reads the transcripts in ~/.claude/projects (or DIR) and its settings in ~/.config/warmline/config.json, and writes nothing.
`;

/** The estimate's formula, printed with every estimate. */
const FORMULA =
  "saving = price factor x (calls to auto x (cache-read ratio x (context - after) / 2 - (cost + cache-read ratio x auto) x growth / (auto - after)) + cache-read ratio x (auto - context)), in input tokens of Claude Opus 5.6";

/** The best context's formula, printed with it. */
const BEST = "best context = after + square root of (2 x (cost + cache-read ratio x after) x growth / cache-read ratio), at most auto";

/** What no estimate counts. */
const TOKENS_ONLY = "Tokens only: what a compaction loses is not counted, and following this advice means more compactions.";

/** What the table says when every floor is off. */
const NO_FLOOR = "No early advice by default: the sessions compact by themselves. --floor TOKENS asks for it from that context on, --floor 0 from the best context.";

/** A session is active for an hour after its last call. */
const ACTIVE_MS = 3_600_000;

/** A day, milliseconds. */
const DAY_MS = 86_400_000;

/** What the command line asks. */
interface Flags {
  /** The projects folder. */
  readonly projects: string;
  /** The clock, milliseconds since the epoch. */
  readonly now: number;
  /** The sessions whose task has ended. */
  readonly ended: readonly string[];
  /** The saving a compaction must be over. */
  readonly min: number;
  /** The floor for every session, or undefined to take the config file's. */
  readonly floor: Floor | undefined;
  /** How many days of transcripts the constants are learned from. */
  readonly learnDays: number;
  /** Whether names and paths are hidden. */
  readonly anonymise: boolean;
  /** Whether to print JSON. */
  readonly json: boolean;
  /** Whether to print the usage only. */
  readonly help: boolean;
}

/** An input that could not be read. */
class Unreadable extends Error {
  /** The path. */
  readonly path: string;
  /** The system's error code. */
  readonly code: string;

  constructor(path: string, cause: unknown) {
    super();
    this.path = path;
    this.code = codeOf(cause);
  }
}

/** One session, as both outputs show it. */
interface Row {
  /** Its folder name, or session-n. */
  readonly session: string;
  /** The live context, tokens. */
  readonly context: number;
  /** Context added per call. */
  readonly growth: number;
  /** Calls since its last compaction. */
  readonly callsSinceCompaction: number;
  /** Calls left before the automatic compaction, or null when unknown. */
  readonly callsToAuto: number | null;
  /** The estimated saving, or null when unknown. */
  readonly saving: number | null;
  /** The best context to compact at, or null when unknown. */
  readonly best: Best | null;
  /** The advice. */
  readonly advice: Advice;
  /** How many times more compactions following it means, or null when it is not to compact. */
  readonly timesCompactions: number | null;
  /** The floor it was held to, tokens, or null for none. */
  readonly floor: number | null;
}

/**
 * The floor a flag gives.
 * @throws {Error} when it has none of a floor's forms
 */
function floorFlag(given: string | undefined): Floor | undefined {
  if (given === undefined) return undefined;
  const floor = floorOf(/^\d+$/.test(given) ? Number(given) : given);
  if (floor === undefined) throw new Error(`--floor takes ${FORMS}`);
  return floor;
}

/**
 * Parses the flags.
 * @throws {Error} on an unknown flag or a value that is no number
 */
function flagsOf(argv: readonly string[], io: Io): Flags {
  const text = { type: "string" } as const;
  const yes = { type: "boolean", default: false } as const;
  const { values } = parseArgs({
    args: [...argv],
    options: { projects: text, now: text, ended: { type: "string", multiple: true, default: [] }, min: text, floor: text, "learn-days": text, anonymise: yes, json: yes, help: yes },
  });
  const number = (name: "now" | "min" | "learn-days", fallback: number): number => {
    const given = values[name];
    if (given === undefined) return fallback;
    const value = given.trim() === "" ? NaN : Number(given);
    if (!Number.isFinite(value) || value < 0) throw new Error(`--${name} takes a number, 0 or more`);
    return value;
  };
  return {
    projects: values.projects ?? io.projects,
    now: number("now", io.now / 1000) * 1000,
    ended: values.ended,
    min: number("min", MIN),
    floor: floorFlag(values.floor),
    learnDays: number("learn-days", 7),
    anonymise: values.anonymise,
    json: values.json,
    help: values.help,
  };
}

/**
 * Waits for a read of that path; its failure names the path.
 * @throws {Unreadable} when the read fails
 */
async function reading<T>(path: string, read: Promise<T>): Promise<T> {
  try {
    return await read;
  } catch (error) {
    throw new Unreadable(path, error);
  }
}

/** An active session: its folder and its calls. */
interface Active {
  /** The folder's name. */
  readonly folder: string;
  /** Whether it runs a 1M-token window. */
  readonly window1m: boolean;
  /** The calls since its last compaction. */
  readonly segment: Segment;
  /** The model of its last call. */
  readonly model: string;
}

/** What was read. */
interface Read {
  /** How many transcripts. */
  readonly transcripts: number;
  /** Changed in the last how many days. */
  readonly days: number;
  /** The unusable lines. */
  readonly malformed: number;
}

/** What the transcripts gave. */
interface Gathered {
  /** The active sessions, largest context first. */
  readonly active: readonly Active[];
  /** The constants. */
  readonly known: Constants;
  /** What was read. */
  readonly read: Read;
}

/** What the calls since a session's last compaction tell; just after one, before any call, the context is the last known and nothing is to gain. */
function currentOf(last: Call, since: readonly Call[]): Segment {
  return segmentOf(since) ?? { ctx: contextOf(last), growth: 0, calls: 0 };
}

/** Reads the recent transcripts: the active sessions, and the constants all of them teach. */
async function gather(asked: Flags): Promise<Gathered> {
  const active: Active[] = [];
  const compactions: Compaction[] = [];
  let malformed = 0;
  const listed = await reading(asked.projects, listTranscripts(asked.projects));
  const from = asked.now - asked.learnDays * DAY_MS;
  const recent = listed.filter(({ modified }) => modified >= from);
  for (const { folder, path } of recent) {
    const found = await reading(path, readCalls(path));
    malformed += found.malformed;
    const calls = found.calls.filter(({ at }) => at <= asked.now);
    const marks = found.marks.filter(({ at }) => at <= asked.now);
    // A transcript changed lately can hold much older compactions.
    compactions.push(...compactionsOf(calls, marks.filter(({ at }) => at >= from)));
    const last = calls.at(-1);
    if (last !== undefined && last.at >= asked.now - ACTIVE_MS) active.push({ folder, window1m: isWindow1m(calls, marks), segment: currentOf(last, sinceLast(calls, marks)), model: last.model });
  }
  return { active: active.sort((left, right) => right.segment.ctx - left.segment.ctx), known: learn(compactions), read: { transcripts: recent.length, days: asked.learnDays, malformed } };
}

/**
 * The floors asked for: the flag's for every session, or else the config file's, or else none.
 * @throws {Unreadable} when there is a config file and it cannot be read
 * @throws {ConfigError} when it says something warmline does not understand
 */
async function floorsOf(asked: Flags, io: Io): Promise<Floors> {
  if (asked.floor !== undefined) return { ...OFF, floor: asked.floor };
  try {
    return parseConfig(await readFile(io.config, "utf8"));
  } catch (error) {
    if (error instanceof ConfigError) throw error;
    if (codeOf(error) === "ENOENT") return OFF;
    throw new Unreadable(io.config, error);
  }
}

/** The active sessions' names: the folder's, numbered from its second transcript on. */
function namesOf(active: readonly Active[]): string[] {
  const seen = new Map<string, number>();
  return active.map(({ folder }) => {
    const count = (seen.get(folder) ?? 0) + 1;
    seen.set(folder, count);
    return count === 1 ? folder : `${folder} (${String(count)})`;
  });
}

/** One session's row. */
function rowOf(one: Active, session: string, ended: boolean, known: Constants, min: number, floors: Floors): Row {
  const { ctx, growth, calls } = one.segment;
  const price = priceOf(one.model, ctx);
  const floor = price === undefined ? undefined : floorFor(floors, one.model, triggerOf(one.window1m, known));
  const { advice, estimate, times } =
    price === undefined
      ? { advice: "unknown" as const, estimate: undefined, times: undefined }
      : advise({ ctx, growth, window1m: one.window1m, cacheRead: price.cacheRead, factor: factorOf(price), ended }, known, min, floor);
  return { session, context: ctx, growth, callsSinceCompaction: calls, callsToAuto: estimate?.calls ?? null, saving: estimate?.saving ?? null, best: estimate?.best ?? null, advice, timesCompactions: times ?? null, floor: floor ?? null };
}

/** The JSON output. */
function jsonOf(rows: readonly Row[], known: Constants, read: Read): string {
  const { auto, autoSource, autoSamples, auto1m, auto1mSamples, post, cost, costLow, source, samples } = known;
  const constants = {
    auto: { value: auto, source: autoSource, samples: autoSamples },
    auto1m: { value: auto1m ?? null, source: auto1m === undefined ? "unknown" : "learned", samples: auto1mSamples },
    after: { value: post, source, samples },
    cost: { value: cost, source, samples },
    costLow: { value: costLow, source, samples },
  };
  return `${JSON.stringify({ estimate: true, formula: FORMULA, bestContext: BEST, note: TOKENS_ONLY, prices: PRICE_SOURCE, constants, read: { transcripts: read.transcripts, days: read.days }, malformed: read.malformed, sessions: rows }, null, 2)}\n`;
}

/** Tokens in thousands. */
function thousands(tokens: number): string {
  return (tokens / 1000).toFixed(0);
}

/** The table output. */
function tableOf(rows: readonly Row[], known: Constants, read: Read, off: boolean): string {
  const lines = rows.map((row) => {
    const saving = row.saving === null ? "-" : (row.saving / 1e6).toFixed(2);
    const best = row.best === null ? "-" : `${thousands(row.best.low)}-${thousands(row.best.high)}`;
    const more = row.timesCompactions === null ? "" : ` (${row.timesCompactions.toFixed(1)} x the compactions)`;
    return `| ${row.session} | ${thousands(row.context)} | ${(row.growth / 1000).toFixed(2)} | ${String(row.callsSinceCompaction)} | ${String(row.callsToAuto ?? "-")} | ${saving} | ${best} | ${row.advice}${more} |`;
  });
  const from = (source: string, samples: number): string => `(${source}, ${String(samples)} compactions)`;
  const wide = known.auto1m === undefined ? `unknown (${String(known.auto1mSamples)} compactions)` : `${thousands(known.auto1m)}k ${from("learned", known.auto1mSamples)}`;
  const shared = from(known.source, known.samples);
  return [
    `Read: ${String(read.transcripts)} transcripts, those changed in the last ${String(read.days)} days; the constants are learned from their compactions of those days.`,
    "",
    "| session | context (k) | growth/call (k) | calls since compaction | calls to auto | saving (M, ESTIMATE) | best context (k, ESTIMATE) | advice |",
    "|---|---|---|---|---|---|---|---|",
    ...lines,
    "",
    ...(rows.length === 0 ? ["No session made a call in the last hour."] : []),
    ...(off ? [NO_FLOOR] : []),
    TOKENS_ONLY,
    `ESTIMATE: ${FORMULA}.`,
    `ESTIMATE: ${BEST}. A range: the summary's length is not measured; the advice waits for the higher end.`,
    `Prices: ${PRICE_SOURCE.url}, read ${PRICE_SOURCE.read}.`,
    `Constants: auto ${thousands(known.auto)}k ${from(known.autoSource, known.autoSamples)}; auto past 500k ${wide}; after ${thousands(known.post)}k ${shared}; cost ${thousands(known.costLow)}k to ${thousands(known.cost)}k ${shared}.`,
    "Defaults: one user's medians over 7 days, measured 2026-12-26, for a user with no history yet: not universal.",
    "unknown: the automatic trigger past 500k was not learned (it takes 5 compactions), or the model has no price in the table.",
    ...(read.malformed === 0 ? [] : [`Skipped: ${String(read.malformed)} malformed lines.`]),
    "",
  ].join("\n");
}

/** Advises, once the flags are known. */
async function print(asked: Flags, io: Io): Promise<number> {
  const floors = await floorsOf(asked, io);
  const { active, known, read } = await gather(asked);
  const names = namesOf(active);
  const rows = active.map((one, i) => {
    const name = String(names[i]);
    return rowOf(one, asked.anonymise ? `session-${String(i + 1)}` : name, asked.ended.includes(name), known, asked.min, floors);
  });
  const unmatched = asked.ended.filter((name) => !names.includes(name)).length;
  if (unmatched > 0) io.err(`warmline: --ended names that match no active session: ${String(unmatched)}\n`);
  io.out(asked.json ? jsonOf(rows, known, read) : tableOf(rows, known, read, isOff(floors)));
  return 0;
}

/** Runs the command; resolves to its exit status (0 advice given, 2 unreadable input, 64 bad usage). */
export async function run(argv: readonly string[], io: Io): Promise<number> {
  let asked: Flags;
  try {
    asked = flagsOf(argv, io);
  } catch (error) {
    io.err(`warmline: ${messageOf(error)}\n${USAGE}`);
    return 64;
  }
  if (asked.help) {
    io.out(USAGE);
    return 0;
  }
  try {
    return await print(asked, io);
  } catch (error) {
    if (error instanceof ConfigError) {
      io.err(`warmline: wrong config file${asked.anonymise ? ", its path and fault hidden by --anonymise" : ` ${io.config}: ${error.message}`}\n`);
      return 2;
    }
    if (!(error instanceof Unreadable)) throw error;
    const what = asked.anonymise ? "a transcript or folder, its path hidden by --anonymise" : error.path;
    io.err(`warmline: cannot read ${what} (${error.code})\n`);
    return 2;
  }
}
