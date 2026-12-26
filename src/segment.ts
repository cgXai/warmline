/** Splits a session's calls at its compactions; measures its growth since the last one; learns the constants from Claude Code's own marks. */
import { DEFAULTS } from "./model.ts";
import type { Constants } from "./model.ts";
import { priceOf, rewriteCost } from "./prices.ts";
import type { Usage } from "./prices.ts";

/** One main-thread call, the only fields the advisor keeps. */
export interface Call {
  /** When the call was made, milliseconds since the epoch. */
  readonly at: number;
  /** The model string. */
  readonly model: string;
  /** Its token counts. */
  readonly usage: Usage;
}

/** Past this context a session runs a 1M-token window, and its trigger is learned apart from the standard one. */
const SPLIT = 500_000;

/** How many compactions a constant takes to be learned. */
const ENOUGH = 5;

/** A call's context: everything it sent, cached or not. */
export function contextOf(call: Call): number {
  const { input, cacheRead, cacheWrite5m, cacheWrite1h } = call.usage;
  return input + cacheRead + cacheWrite5m + cacheWrite1h;
}

/** The calls since the last compaction and the growth per call over them. */
export interface Segment {
  /** The live context. */
  readonly ctx: number;
  /** Context added per call. */
  readonly growth: number;
  /** Calls in the segment. */
  readonly calls: number;
}

/** A session's current segment (calls oldest first), or undefined when it has no call: back to a context more than halved or more than doubled between two calls. */
export function segmentOf(calls: readonly Call[]): Segment | undefined {
  const [ctx, ...older] = calls.map(contextOf).reverse();
  if (ctx === undefined) return undefined;
  let [first, count] = [ctx, 1];
  for (const before of older) {
    if (before > first * 2 || before * 2 < first) break;
    first = before;
    count += 1;
  }
  return { ctx, growth: count === 1 ? 0 : (ctx - first) / (count - 1), calls: count };
}

/** A compaction as Claude Code marks it in the transcript, the only fields the advisor keeps. */
export interface Mark {
  /** The line's id, which a resumed session's copy keeps. */
  readonly id: unknown;
  /** When it happened, milliseconds since the epoch. */
  readonly at: number;
  /** Whether Claude Code started it by itself. */
  readonly auto: boolean;
  /** The context before it. */
  readonly before: number;
  /** Claude Code's own size after it, or undefined when the mark does not say: an upper bound of the summary's length. */
  readonly summary: number | undefined;
}

/** The calls since the last compaction marked. */
export function sinceLast(calls: readonly Call[], marks: readonly Mark[]): readonly Call[] {
  const from = Math.max(-Infinity, ...marks.map(({ at }) => at));
  return calls.filter(({ at }) => at > from);
}

/** One compaction, with what the calls around its mark tell. */
export interface Compaction extends Mark {
  /** What it left and what it cost, or undefined when the transcript or the price table does not tell. */
  readonly result: Result | undefined;
}

/** What a compaction left, and its cost. */
export interface Result {
  /** Context of the first call after it. */
  readonly after: number;
  /** What it cost besides reading the old context, input tokens of its own model, with the longest summary possible. */
  readonly cost: number;
  /** The same with no summary at all. */
  readonly costLow: number;
}

/** A compaction's result, from the first call after it: what that call writes to the cache again, and the summary, written by a call the transcript does not hold. */
function resultOf({ at, summary }: Mark, calls: readonly Call[]): Result | undefined {
  // A copied call can hold no tokens: it says nothing of the new context.
  const next = calls.find((one) => one.at > at && contextOf(one) > 0);
  if (next === undefined || summary === undefined) return undefined;
  const after = contextOf(next);
  const price = priceOf(next.model, after);
  if (price === undefined) return undefined;
  const costLow = rewriteCost(next.usage, price);
  return { after, cost: costLow + price.output * summary, costLow };
}

/** The compactions marked in one session, with its calls (oldest first). */
export function compactionsOf(calls: readonly Call[], marks: readonly Mark[]): Compaction[] {
  return marks.map((mark) => ({ ...mark, result: resultOf(mark, calls) }));
}

/** The median of some numbers, or undefined under enough of them. */
function medianOf(values: readonly number[]): number | undefined {
  if (values.length < ENOUGH) return undefined;
  const sorted = values.toSorted((left, right) => left - right);
  const middle = sorted.slice(Math.ceil(sorted.length / 2) - 1, Math.floor(sorted.length / 2) + 1);
  return middle.reduce((sum, value) => sum + value, 0) / middle.length;
}

/** Learns the constants from every session's compactions, each id counted once; the cited defaults under 5 of them. */
export function learn(all: readonly Compaction[]): Constants {
  const once = new Map<unknown, Compaction>();
  // Of two copies of a compaction, the one whose result is known.
  for (const one of all) if (once.get(one.id)?.result === undefined) once.set(one.id, one);
  const found = [...once.values()];
  // A manual compaction does not say where the automatic one fires.
  const triggers = found.filter((one) => one.auto).map(({ before }) => before);
  const [standard, wide] = [triggers.filter((before) => before <= SPLIT), triggers.filter((before) => before > SPLIT)];
  const results = found.flatMap(({ result }) => result ?? []);
  const [auto, auto1m] = [medianOf(standard), medianOf(wide)];
  const [post, cost, costLow] = [medianOf(results.map(({ after }) => after)), medianOf(results.map((one) => one.cost)), medianOf(results.map((one) => one.costLow))];
  return {
    ...DEFAULTS,
    ...(auto !== undefined && { auto, autoSource: "learned", autoSamples: standard.length }),
    ...(post !== undefined && cost !== undefined && costLow !== undefined && { post, cost, costLow, source: "learned", samples: results.length }),
    auto1m,
    auto1mSamples: wide.length,
  };
}

/** Whether a session runs a 1M-token window: its context went past the split at its last automatic compaction, or since. A manual one says nothing of the window. */
export function isWindow1m(calls: readonly Call[], marks: readonly Mark[]): boolean {
  const last = marks.filter(({ auto }) => auto).toSorted((left, right) => left.at - right.at).slice(-1);
  return last.some(({ before }) => before > SPLIT) || sinceLast(calls, last).some((one) => contextOf(one) > SPLIT);
}
