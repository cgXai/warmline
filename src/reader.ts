/** Reads Claude Code's transcripts read-only, line by line, keeping only each call's time, model and usage counts. */
import type { Call } from "./segment.ts";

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

/** The main-thread transcripts under a projects folder, sorted by path: the .jsonl files directly inside its folders (subagents' lie deeper). */
export function listTranscripts(_projects: string): Promise<Transcript[]> {
  return Promise.reject(new Error("not implemented"));
}

/** Reads one transcript as a stream; Claude Code writes one line per content block, so a message id counts once. */
export function readCalls(_path: string): Promise<Reading> {
  return Promise.reject(new Error("not implemented"));
}

/** Keeps a parsed line's call fields only; undefined when it is not a main-thread call, "malformed" when its time or counts are impossible. */
export function callOf(_line: unknown): Call | "malformed" | undefined {
  throw new Error("not implemented");
}
