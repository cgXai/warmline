# warmline

**Status: pre-alpha, not published.** warmline is a command-line tool for Claude Code users. For each session with a call in the last hour, it estimates whether compacting the session now would save tokens, and it prints one piece of advice.

> **Expect `keep` almost always.** On one user's 22 active sessions (2026-12-26), warmline said `keep` for all of them. With the default constants and `--min`, on Opus 5.6, `compact now` takes a context that grows by less than about 650 tokens per call; the 16 that were past 100,000 tokens grew by about 1,260 (median).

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
- From each call it keeps the time, the model and the token counts. From each compaction Claude Code marks in the transcript, it keeps the time, whether it was automatic, and the sizes before and after. It also reads the ids of both, only to count each once. The lines that hold them are parsed whole, but message contents are never kept or printed.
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
- **auto** is the context at which the automatic compaction happens, **after** the context of the first call after it, and **cost** what a compaction costs.

### Where auto, after and cost come from

warmline learns them from your own compactions, which Claude Code marks in the transcripts with their sizes. It takes the medians over the compactions of the last 7 days (change it with `--learn-days`): a **recent sample**, not your whole history. Only automatic compactions count for `auto`; manual ones count for the other two. A compaction copied into a resumed session's transcript counts once. Every output says how many transcripts were read, and over how many compactions each constant was learned.

With fewer than 5 compactions, it uses these defaults and says so:

| Constant | Default | Source |
|---|---|---|
| auto | 367,000 tokens | median of 628 automatic compactions |
| after | 100,000 tokens | median of 627 compactions |
| cost | 370,000 tokens | the same |

These are **one user's medians over 7 days**, measured with warmline itself on 2026-12-26 and rounded to a thousand. They are a starting point for a user with no history, not universal values. What warmline learns from your own compactions always comes first.

The learned cost of one compaction is itself an estimate. The transcript holds neither the call that writes the summary nor the summary's length. warmline counts one cache read of the old context, the summary as output tokens, and the first call after it. For the summary's length it takes Claude Code's own size after the compaction, which is an **upper bound**: the real cost is probably lower, so the advice leans towards `keep`.

## Limits

- **Contexts past 500,000 tokens.** A session counts as a 1M-window one when its context passed 500,000 at its last automatic compaction, or since. The automatic trigger there is learned separately, from at least 5 such compactions. Until then the advice is `unknown`. A session that has never compacted and is still under 500,000 is treated as a standard one, even if its window is larger.
- **No marks, no learning.** Without Claude Code's compaction marks (an older version, for example), warmline uses the defaults. A drop in context alone is not counted as a compaction.
- **Just after a compaction**, before the next call, the table still shows the old context, with 0 calls since the compaction and the advice `keep`.
- **Growth is an average** since the last compaction. The next calls can be larger or smaller.
- **Quality is not estimated.** warmline counts tokens only; what a compaction loses is yours to judge.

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
  | `src/segment.ts` | 169 | 69 | 100 | 0 |
  | `src/reader.ts` | 220 | 95 | 125 | 0 |
  | `src/cli/run.ts` | 200 | 71 | 129 | 0 |

  Ten changes survived the first runs. Seven showed a missing test, now written; three changed nothing a user could see, and that code was simplified. `src/cli/bin.ts`, which only connects the real clock, folder and output, is left out of both mutation testing and coverage.
- **Memory of a mutation run**, one worker, summed over its processes: 0.9 to 1.7 GiB. Two runs of nearly the same file differed by about 100 MiB. For `src/cli/run.ts`, smaller line ranges did not lower the peak, but capping each Node.js process's heap did, from about 1.6 to 1.0 GiB. The capped runs of that file had no timeout and no crash: its changes that did not compile all carry a TypeScript error. The cap changes when memory is freed, not which changes are tested: `NODE_OPTIONS=--max-old-space-size=512 pnpm mutants --concurrency 1`.
- **The privacy tests were tried on three planted leaks**: message contents or a compaction mark's other fields printed in the session column, and `--anonymise` printing the folder name. They failed on each, and passed on the untouched code.

Every fixture is synthetic. A test refuses any transcript, home path or session folder name in the tree.
