/** The advisor's model: pure functions over a session's context, its growth per call and the learned constants. */

/** Where a constant comes from: learned from this user's transcripts, or this tool's cited default. */
export type Source = "learned" | "default";

/** The constants of the estimate, each with its source and sample count. */
export interface Constants {
  /** Context (tokens) at which the automatic compaction fires, for a standard window. */
  readonly auto: number;
  /** Where the standard trigger comes from: it stays the default under 5 standard compactions, even when the others are learned. */
  readonly autoSource: Source;
  /** How many compactions the standard trigger rests on. */
  readonly autoSamples: number;
  /** The same for a 1M-token window, or undefined when it could not be learned (never guessed). */
  readonly auto1m: number | undefined;
  /** How many compactions past the split were seen, learned from or not. */
  readonly auto1mSamples: number;
  /** Context of the first call after a compaction. */
  readonly post: number;
  /** What a compaction costs besides reading the old context, in input tokens of the session's own model, with the longest summary possible. */
  readonly cost: number;
  /** The same with no summary at all: its length is not measured, so the truth lies between. */
  readonly costLow: number;
  /** Where post and the costs come from. */
  readonly source: Source;
  /** How many compactions they were learned from. */
  readonly samples: number;
}

/**
 * The defaults, used below 5 compactions to learn from: this tool's own medians over one user's 7 days, measured 2026-12-26, rounded
 * to a thousand tokens. A default for a user with no history, not a universal: the learned constants always come first.
 */
export const DEFAULTS: Constants = { auto: 367_000, autoSource: "default", autoSamples: 628, auto1m: undefined, auto1mSamples: 0, post: 100_000, cost: 344_000, costLow: 150_000, source: "default", samples: 627 };

/** The advice is to keep unless the saving is over this: break-even. */
export const MIN = 0;

/** The four advices. */
export type Advice = "keep" | "compact now" | "clear at next boundary" | "unknown";

/** One session's state, as the advice needs it. */
export interface SessionState {
  /** The live context, tokens. */
  readonly ctx: number;
  /** The context added per call since the last compaction. */
  readonly growth: number;
  /** Whether this session runs a 1M-token window. */
  readonly window1m: boolean;
  /** Cache-read price as a multiple of the model's base input price. */
  readonly cacheRead: number;
  /** The model's base input price relative to the reference model's. */
  readonly factor: number;
  /** Whether the user said the session's task has ended. */
  readonly ended: boolean;
}

/** The context at which compacting every time costs least per call: a range, since the summary's length is not measured. */
export interface Best {
  /** With no summary at all. */
  readonly low: number;
  /** With the longest summary possible: the one the advice waits for. */
  readonly high: number;
}

/** The estimate: calls left before the automatic compaction, the saving of compacting now (reference tokens), and the best context. */
export interface Estimate {
  /** Calls left before the automatic trigger. */
  readonly calls: number;
  /** Estimated saving, reference input tokens (negative when waiting is cheaper). */
  readonly saving: number;
  /** The best context to compact at, or undefined when there is none to find: no growth, or a trigger no higher than the context after. */
  readonly best: Best | undefined;
  /** Context added between two automatic compactions. */
  readonly cycle: number;
}

/** The best context for one cost. A higher one makes compactions rarer, a lower one makes each call read less; at most the automatic trigger. */
function bestOf(auto: number, post: number, cost: number, { cacheRead, growth }: SessionState): number {
  return Math.min(auto, post + Math.sqrt((2 * (cost + cacheRead * post) * growth) / cacheRead));
}

/** The automatic trigger of a session, or undefined when it is unknown. */
export function triggerOf(window1m: boolean, known: Constants): number | undefined {
  return window1m ? known.auto1m : known.auto;
}

/** The estimate for one session, or undefined when its trigger is unknown. */
export function estimate(state: SessionState, known: Constants): Estimate | undefined {
  const { ctx, growth, cacheRead } = state;
  const { post, cost, costLow } = known;
  const auto = triggerOf(state.window1m, known);
  if (auto === undefined) return undefined;
  if (growth <= 0 || auto <= post) return { calls: 0, saving: 0, best: undefined, cycle: auto - post };
  const best: Best = { low: bestOf(auto, post, costLow, state), high: bestOf(auto, post, cost, state) };
  // At the trigger or past it, nothing is left to save.
  const left = Math.max(0, auto - ctx);
  const calls = left / growth;
  // Compacting now puts the whole future that many calls ahead of waiting. Waiting reads (ctx + auto) / 2 at each of them; being ahead is
  // worth their average cost: (post + auto) / 2 read, and their share of one compaction at the trigger, (auto - post) / growth calls apart.
  const perCall = (cacheRead * (ctx - post)) / 2 - ((cost + cacheRead * auto) * growth) / (auto - post);
  // And a compaction now reads a smaller context than one at the trigger.
  return { calls: Math.floor(calls), saving: state.factor * (calls * perCall + cacheRead * left), best, cycle: auto - post };
}

/** The advice for one session, with its estimate. */
export interface Advised {
  /** The advice. */
  readonly advice: Advice;
  /** The estimate, or undefined when the trigger is unknown. */
  readonly estimate: Estimate | undefined;
  /** How many times more compactions than the automatic ones following this advice means, or undefined when it is to keep or unknown. */
  readonly times: number | undefined;
}

/**
 * The advice for one session: compact once the context reaches the best one and the floor, when that saves more than the minimum. Without a
 * floor, never: the session compacts by itself. A session the user says has ended is advised all the same, from the best context.
 */
export function advise(state: SessionState, known: Constants, min: number, floor: number | undefined): Advised {
  const found = estimate(state, known);
  if (found === undefined) return { advice: "unknown", estimate: undefined, times: undefined };
  const { best, saving, cycle } = found;
  const from = Math.max(best?.high ?? Infinity, floor ?? (state.ended ? 0 : Infinity));
  if (state.ctx < from || saving <= min) return { advice: "keep", estimate: found, times: undefined };
  return { advice: state.ended ? "clear at next boundary" : "compact now", estimate: found, times: cycle / (from - known.post) };
}
