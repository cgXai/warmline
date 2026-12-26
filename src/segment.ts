/** Splits a session's calls at its compactions; measures its growth since the last one; learns the constants. */
import { DEFAULTS } from "./model.ts";
import type { Constants } from "./model.ts";
import { ownCost, priceOf } from "./prices.ts";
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

/** The calls since the last compaction, oldest first, and the growth per call over them. */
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

/** One compaction seen in a session: the context before and after it, and its cost. */
export interface Compaction {
  /** Context of the last call before the drop. */
  readonly before: number;
  /** Context of the first call after it. */
  readonly after: number;
  /** Its estimated cost, input tokens of its own model, or undefined for an unknown model. */
  readonly cost: number | undefined;
}

/** A compaction's estimated cost: the summary call, which the transcript does not hold (the old context read once, the new one written), and the first call after it. */
function costOf(last: Call, next: Call): number | undefined {
  const [before, after] = [contextOf(last), contextOf(next)];
  const [old, now] = [priceOf(last.model, before), priceOf(next.model, after)];
  if (old === undefined || now === undefined) return undefined;
  return old.cacheRead * before + old.output * after + ownCost(next.usage, now);
}

/** The compactions in one session's calls (oldest first): each drop below half the previous context, but not to zero. */
export function compactionsOf(calls: readonly Call[]): Compaction[] {
  const found: Compaction[] = [];
  let last: Call | undefined;
  for (const next of calls) {
    if (last !== undefined) {
      const [before, after] = [contextOf(last), contextOf(next)];
      if (after > 0 && after * 2 < before) found.push({ before, after, cost: costOf(last, next) });
    }
    last = next;
  }
  return found;
}

/** The median of some numbers, or undefined under enough of them. */
function medianOf(values: readonly number[]): number | undefined {
  if (values.length < ENOUGH) return undefined;
  const sorted = values.toSorted((left, right) => left - right);
  const middle = sorted.slice(Math.ceil(sorted.length / 2) - 1, Math.floor(sorted.length / 2) + 1);
  return middle.reduce((sum, value) => sum + value, 0) / middle.length;
}

/** Learns the constants from every session's compactions; the cited defaults under 5 of them. */
export function learn(all: readonly Compaction[]): Constants {
  const costed = all.flatMap(({ before, after, cost }) => (cost === undefined ? [] : [{ before, after, cost }]));
  const standard = costed.filter(({ before }) => before <= SPLIT).map(({ before }) => before);
  const wide = costed.filter(({ before }) => before > SPLIT).map(({ before }) => before);
  const [auto, auto1m] = [medianOf(standard), medianOf(wide)];
  const [post, cost] = [medianOf(costed.map(({ after }) => after)), medianOf(costed.map((one) => one.cost))];
  return {
    ...DEFAULTS,
    ...(auto !== undefined && { auto, autoSource: "learned", autoSamples: standard.length }),
    ...(post !== undefined && cost !== undefined && { post, cost, source: "learned", samples: costed.length }),
    auto1m,
    auto1mSamples: wide.length,
  };
}

/** Whether a session runs a 1M-token window: its context ever went past the split. */
export function isWindow1m(calls: readonly Call[]): boolean {
  return calls.some((one) => contextOf(one) > SPLIT);
}
