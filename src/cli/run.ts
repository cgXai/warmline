/** The command line: parses the flags, reads the transcripts, prints the table or the JSON. */

/** What the command needs from the outside world, so that every test controls it. */
export interface Io {
  /** The clock, milliseconds since the epoch. */
  readonly now: number;
  /** The default projects folder. */
  readonly projects: string;
  /** Writes to standard output. */
  readonly out: (text: string) => void;
  /** Writes to standard error. */
  readonly err: (text: string) => void;
}

/** Runs the command; resolves to its exit status (0 advice given, 2 unreadable input, 64 bad usage). */
export function run(_argv: readonly string[], _io: Io): Promise<number> {
  return Promise.reject(new Error("not implemented"));
}
