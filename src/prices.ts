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

/** Every model's base input price in dollars per million tokens, and its cache-read multiplier, by family and version. */
const TABLE: Readonly<Record<string, readonly [input: number, cacheRead: number]>> = {
  "fable-5-2": [8, 0.025],
  "mythos-5-2": [8, 0.025],
  "fable-5-1": [10, 0.025],
  "mythos-5-1": [10, 0.025],
  "fable-5": [10, 0.1],
  "mythos-5": [10, 0.1],
  "opus-5-6": [4, 0.05],
  "opus-5-5": [4, 0.05],
  "opus-5": [5, 0.1],
  "opus-4-8": [5, 0.1],
  "opus-4-7": [5, 0.1],
  "opus-4-6": [5, 0.1],
  "opus-4-5": [5, 0.1],
  "opus-4-1": [15, 0.1],
  "opus-4": [15, 0.1],
  "sonnet-5-6": [2, 0.05],
  "sonnet-5-5": [2, 0.05],
  "sonnet-5": [2, 0.1],
  "sonnet-4-6": [3, 0.1],
  "sonnet-4-5": [3, 0.1],
  "sonnet-4": [3, 0.1],
  "haiku-5-5": [0.1, 0.1],
  "haiku-4-5": [1, 0.1],
};

/** The one model priced by its prompt's length: past this many tokens, its base input price is the long one. */
const LONG = { model: "haiku-5-5", past: 100_000, input: 0.5 } as const;

/** The reference model's base input price (Opus 5.6): the unit of every estimate. */
const REFERENCE = 4;

/** A family and version inside a model string; a date suffix is not a version. */
const MODEL = /claude-([a-z]+-\d+(?:-\d{1,2}(?!\d))?)/;

/** Whether the table holds that family and version. */
export function isPriced(name: string): boolean {
  return Object.hasOwn(TABLE, name);
}

/** The family and version a model string names, in the table or not, or undefined when it names none. */
export function nameOf(model: string): string | undefined {
  return MODEL.exec(model)?.[1];
}

/** The prices of the model a model string names, for a prompt of that many tokens, or undefined for a model the table does not hold. */
export function priceOf(model: string, prompt: number): Price | undefined {
  const name = nameOf(model);
  if (name === undefined) return undefined;
  const row = TABLE[name];
  if (row === undefined) return undefined;
  const input = name === LONG.model && prompt > LONG.past ? LONG.input : row[0];
  return { input, cacheRead: row[1], cacheWrite5m: 1.25, cacheWrite1h: 2, output: 5 };
}

/** A price's base input relative to the reference model's (Opus 5.6). */
export function factorOf(price: Price): number {
  return price.input / REFERENCE;
}

/** What a call's cache writes cost more than reading the same tokens from the cache, in input tokens of its own model: the extra cost of the first call after a compaction. */
export function rewriteCost(usage: Usage, price: Price): number {
  return (price.cacheWrite5m - price.cacheRead) * usage.cacheWrite5m + (price.cacheWrite1h - price.cacheRead) * usage.cacheWrite1h;
}
