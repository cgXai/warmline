# warmline

**Status: pre-alpha, not published.** warmline is a command-line tool for Claude Code users. For each session with a call in the last hour, it estimates whether compacting the session now would save tokens, and it prints one piece of advice.

> **Known problem: do not rely on the advice yet.** A first run on real transcripts showed two faults. A session that once passed 500,000 tokens is treated as a 1M-window session for good, which can say `compact now` wrongly. The learned cost of a compaction is too high, which can say `keep` wrongly. The tests pass because their synthetic sessions did not show this. A fix is planned.

Every saving it prints is an **estimate**, never a measurement. warmline never compacts anything itself.

```sh
warmline                  # a table, one row per active session
warmline --anonymise      # the same, safe to share: session-1, session-2...
warmline --json           # the same fields, for a script
```

## The advice

| Advice | When | What to do |
|---|---|---|
| `keep` | the estimated saving is under `--min` (default 1,000,000 tokens), or the context is under `--floor` (default 150,000) | nothing: leave it to the automatic compaction |
| `compact now` | the saving reaches `--min` | write down the state of the work, then `/compact <focus>` at the next pause |
| `clear at next boundary` | the same, and you said the session's task has ended (`--ended SESSION`) | write down the state of the work, then `/clear` |
| `unknown` | the session's automatic trigger could not be learned, or its model has no price in the table | nothing: warmline does not guess |

The default `--min` is high on purpose: a compaction can lose details and constraints that the session still needs.

## Options

| Option | Meaning |
|---|---|
| `--projects DIR` | the transcripts' folder (default `~/.claude/projects`) |
| `--ended SESSION` | this session's task has ended; repeatable; the name is the one the table shows without `--anonymise` |
| `--min TOKENS`, `--floor TOKENS` | the thresholds above |
| `--learn-days DAYS` | read the transcripts changed in the last DAYS days (default 7) |
| `--anonymise` | print no folder name, path or model |
| `--json` | print JSON |
| `--now EPOCH_SECONDS` | use this time as the clock |
| `--help` | print the usage |

Exit status: 0 when it advises, 2 when a folder or transcript cannot be read, 64 for a wrong option.

## What it reads, and what it never does

- It reads `~/.claude/projects/*/*.jsonl`, **read-only**. Subagents' transcripts are left out.
- **Nothing leaves your machine**: warmline has no network code, writes no file and has no runtime dependency.
- From each call it keeps the time, the model and the token counts. It also reads the message's id, only to count each call once. The line that holds them is parsed whole, but message contents are never kept or printed.
- The table shows these columns: **session**, context, growth per call, calls since the last compaction, calls to the automatic compaction, estimated saving, advice.
- **The session column is the transcript folder's name, which can contain your user name and your project's name.** Use `--anonymise` before you share the output: rows become `session-1`, `session-2`..., numbered from the largest context. An error message then hides the path too.

Tests hold each of these: a marker planted in message contents and in a folder name must never be printed, and a scan of the source refuses any import that is not on a short read-only list.

## How the saving is estimated

```
saving = price factor x (cache-read ratio x (context - after) x calls to auto - cost)
calls to auto = (auto - context) / growth per call, rounded down
```

Each call reads the whole context again from the cache. Compacting now makes the context smaller for every call until the automatic compaction would have happened anyway. The saving is in input tokens of Claude Opus 5.6.

- **Cache-read ratio** and **price factor** (the model's input price over Opus 5.6's) come from [the published price table](https://platform.claude.com/docs/en/about-claude/pricing), read on 2026-12-26. They are copied into `src/prices.ts` and do not update themselves.
- **auto** is the context at which the automatic compaction happens, **after** the context just after it, and **cost** what a compaction costs.

### Where auto, after and cost come from

warmline learns them from your own compactions: it takes the medians over the transcripts it reads. This is a **sample of recent transcripts** (the last 7 days unless you change `--learn-days`), not your whole history. Every output says how many transcripts were read, and over how many compactions each constant was learned.

With fewer than 5 compactions, it uses these defaults and says so:

| Constant | Default | Source |
|---|---|---|
| auto | 367,000 tokens | median of 290 automatic compactions, one machine, one week of December 2026 |
| after | 36,000 tokens | the same |
| cost | 220,000 tokens | the same |

The learned cost of one compaction is itself an estimate. The transcript does not hold the call that writes the summary, so warmline counts one cache read of the old context, output tokens for the whole new context, and the first call after it.

## Limits

- **Contexts past 500,000 tokens.** Their automatic trigger is learned separately, and only from 5 compactions past that size. Until then the advice is `unknown`. A session that will grow past 500,000 but has not yet is treated like the others.
- **A compaction is seen as a drop** of the context below half of the previous call's. Manual and idle compactions count too, and they can lower the learned trigger.
- **The defaults are one machine's medians.** Yours can differ.
- **Growth is an average** since the last compaction. The next calls can be larger or smaller.
- **Quality is not estimated.** warmline counts tokens only; what a compaction loses is yours to judge.
- **A resumed session copied to a new transcript** can have its compactions counted twice in the medians.

## Development

Node.js 22.18 or later, and pnpm.

```sh
pnpm check      # types, lint, tests with 100 % coverage
pnpm mutants    # mutation testing
```

### Test notes

- **The source scan** (`test/source.test.ts`) refuses any import or name in `src` that could reach the network, write a file or start a process. `pnpm test` runs it. The mutation run leaves it out (`vitest.mutants.config.ts`), because Stryker writes its own helper code into every module of `src`, and the scan rightly refuses that code. No mutant is counted as killed by the scan.
- **Mutation testing** changes one small thing at a time in `src` and expects a test to fail. Many of these changes do not compile under the strict types. They say nothing about the tests, so read that column before the last one. The proof for `src/errors.ts` is thin: one change was really tested.

  | File | Changes | Did not compile | Caught by a test | Survived |
  |---|---|---|---|---|
  | `src/errors.ts` | 7 | 6 | 1 | 0 |
  | `src/model.ts` | 45 | 21 | 24 | 0 |
  | `src/prices.ts` | 61 | 35 | 26 | 0 |
  | `src/segment.ts` | 130 | 61 | 69 | 0 |
  | `src/reader.ts` | 150 | 70 | 80 | 0 |
  | `src/cli/run.ts` | 191 | 73 | 118 | 0 |

  Nine changes survived the first runs. Six showed a missing test, now written; three changed nothing a user could see, and that code was simplified. `src/cli/bin.ts`, which only connects the real clock, folder and output, is left out of both mutation testing and coverage.
- **Memory of a mutation run**, one worker, summed over its processes: 0.9 to 1.7 GiB. Two runs of nearly the same file differed by about 100 MiB. For `src/cli/run.ts`, smaller line ranges did not lower the peak, but capping each Node.js process's heap did, from about 1.6 to 1.0 GiB. The capped runs of that file had no timeout and no crash: its 73 changes that did not compile all carry a TypeScript error. The cap changes when memory is freed, not which changes are tested: `NODE_OPTIONS=--max-old-space-size=512 pnpm mutants --concurrency 1`.
- **The privacy tests were tried once on two planted leaks**: message contents printed in the session column, and `--anonymise` printing the folder name. They failed on both, and passed on the untouched code.

Every fixture is synthetic. A test refuses any transcript, home path or session folder name in the tree.
