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
  /** Context just after a compaction. */
  readonly post: number;
  /** A compaction's own cost, in input tokens of the session's own model (the price factor then scales it with the saving). */
  readonly cost: number;
  /** Where post and cost come from. */
  readonly source: Source;
  /** How many compactions they were learned from. */
  readonly samples: number;
}

/**
 * The defaults, used below 5 compactions to learn from: this tool's own medians over one user's 7 days, measured 2026-12-26, rounded
 * to a thousand tokens. A default for a user with no history, not a universal: the learned constants always come first.
 */
export const DEFAULTS: Constants = { auto: 367_000, autoSource: "default", autoSamples: 628, auto1m: undefined, auto1mSamples: 0, post: 100_000, cost: 370_000, source: "default", samples: 627 };

/** Below this context, the advice is always to keep. */
export const FLOOR = 150_000;

/** Below this estimated saving (reference input tokens), the advice is always to keep: a compaction can lose context. */
export const MIN = 1_000_000;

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

/** The estimate: calls left before the automatic compaction, and the saving of compacting now (reference tokens). */
export interface Estimate {
  /** Calls left before the automatic trigger. */
  readonly calls: number;
  /** Estimated saving, reference input tokens (negative when compacting now costs more than it saves). */
  readonly saving: number;
}

/** The estimate for one session, or undefined when its trigger is unknown. */
export function estimate(state: SessionState, known: Constants): Estimate | undefined {
  const auto = state.window1m ? known.auto1m : known.auto;
  if (auto === undefined) return undefined;
  if (state.ctx >= auto || state.growth <= 0) return { calls: 0, saving: 0 };
  // Without a compaction the context runs ctx + i x growth, with one post + i x growth: ctx - post less to read at each call.
  const calls = Math.floor((auto - state.ctx) / state.growth);
  return { calls, saving: state.factor * (state.cacheRead * (state.ctx - known.post) * calls - known.cost) };
}

/** The advice for one session, with its estimate. */
export function advise(state: SessionState, known: Constants, min: number, floor: number): { readonly advice: Advice; readonly estimate: Estimate | undefined } {
  const found = estimate(state, known);
  if (found === undefined) return { advice: "unknown", estimate: undefined };
  if (state.ctx < floor || found.saving < min) return { advice: "keep", estimate: found };
  return { advice: state.ended ? "clear at next boundary" : "compact now", estimate: found };
}
