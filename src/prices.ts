/**
 * The published price table the estimates rest on: base input price per million tokens and the multipliers of it.
 * Source: https://platform.claude.com/docs/en/about-claude/pricing, read 2026-12-26. Every estimate printed cites it.
 */

/** Where the prices come from, and the day they were read. */
export const PRICE_SOURCE = { url: "https://platform.claude.com/docs/en/about-claude/pricing", read: "2026-12-26" } as const;

/** One model family's prices, as multipliers of its own base input price. */
export interface Price {
  /** Base input price, dollars per million tokens. */
  readonly input: number;
  /** A cache read (hit), as a multiple of the base input price. */
  readonly cacheRead: number;
  /** A 5-minute cache write. */
  readonly cacheWrite5m: number;
  /** A 1-hour cache write. */
  readonly cacheWrite1h: number;
  /** An output token. */
  readonly output: number;
}

/** The token counts of one call, as the transcript's usage gives them. */
export interface Usage {
  /** Uncached input tokens. */
  readonly input: number;
  /** Tokens read from the cache. */
  readonly cacheRead: number;
  /** Tokens written to the 5-minute cache. */
  readonly cacheWrite5m: number;
  /** Tokens written to the 1-hour cache. */
  readonly cacheWrite1h: number;
  /** Output tokens. */
  readonly output: number;
}

/** The prices of the model a model string names, for a prompt of that many tokens (Haiku 5.5 charges more past 100,000), or undefined for a model the table does not hold. */
export function priceOf(_model: string, _prompt: number): Price | undefined {
  throw new Error("not implemented");
}

/** A price's base input relative to the reference model's (Opus 5.6). */
export function factorOf(_price: Price): number {
  throw new Error("not implemented");
}

/** One call's cost in input tokens of its own model: each count times its multiplier. */
export function ownCost(_usage: Usage, _price: Price): number {
  throw new Error("not implemented");
}
