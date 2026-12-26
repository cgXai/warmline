/** Splits a session's calls at its compactions; measures its growth since the last one; learns the constants. */
import type { Constants } from "./model.ts";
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

/** A call's context: everything it sent, cached or not. */
export function contextOf(_c: Call): number {
  throw new Error("not implemented");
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

/** A session's current segment (calls oldest first), or undefined when it has no call. */
export function segmentOf(_calls: readonly Call[]): Segment | undefined {
  throw new Error("not implemented");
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

/** The compactions in one session's calls (oldest first). */
export function compactionsOf(_calls: readonly Call[]): Compaction[] {
  throw new Error("not implemented");
}

/** Learns the constants from every session's compactions; the cited defaults under 5 of them. */
export function learn(_all: readonly Compaction[]): Constants {
  throw new Error("not implemented");
}

/** Whether a session runs a 1M-token window: its context ever went past the split. */
export function isWindow1m(_calls: readonly Call[]): boolean {
  throw new Error("not implemented");
}
