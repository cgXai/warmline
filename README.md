# warmline

> **Status: alpha (0.1.0-alpha.1), not on npm yet.** It has not had an independent review, and its default values come from one user's sessions. Expect breaking changes before 0.1.0.

warmline is a command-line tool for Claude Code users, on macOS and Linux. For each session with a call in the last hour, it estimates whether compacting the session now would save tokens, and it prints one piece of advice.

**By default it gives no early advice**: Claude Code sessions compact by themselves, and warmline shows its estimates and says `keep`. Ask for earlier advice with `--floor`, or [in a config file](#set-the-floor-for-good).

> **It counts tokens only.** Each compaction can lose details your session needs. What a compaction loses has not been measured, for any model, and warmline cannot see it. Compacting at the context it finds cheapest means **about twice as many compactions** (for a session growing by 1,200 tokens per call). That is why early advice is your choice. The floor you set with `--floor` is a guard on quality: no measurement says which one is right.

Every saving it prints is an **estimate**, never a measurement. warmline never compacts anything itself.

No support promise: it is shared as it is, to be adapted freely; issues and pull requests are welcome.

## Try it

From a clone, with Node.js 22.18 or later and pnpm:

```sh
pnpm install --frozen-lockfile
pnpm build
node dist/cli/bin.js --anonymise
```

Below, `warmline` stands for `node dist/cli/bin.js`.

```sh
warmline                  # a table, one row per active session; no early advice by default
warmline --floor 300000   # advise compacting, from 300,000 tokens on
warmline --anonymise      # the same, safe to share: session-1, session-2...
warmline --json           # the same fields, for a script
```

## The advice

| Advice | When | What to do |
|---|---|---|
| `keep` | no `--floor` was given, or the context is under it or under its best context, or compacting saves nothing | nothing: leave it to the automatic compaction |
| `compact now` | with `--floor`: the context has reached both, and the saving is over `--min` (default 0) | write down the state of the work, then `/compact <focus>` at the next pause |
| `clear at next boundary` | you said the session's task has ended (`--ended SESSION`), and the context has reached its best context, and `--floor` if you gave one | write down the state of the work, then `/clear` |
| `unknown` | the session's automatic trigger could not be learned, or its model has no price in the table | nothing: warmline does not guess |

With no floor, warmline still advises a clear for a session you name with `--ended`, from its best context.

Beside each advice to compact, warmline prints how many times more compactions following it means, compared with the automatic ones. `--floor 0` gives the advice that is best for tokens alone. The higher the floor, the fewer the extra compactions, and the smaller the saving.

In `--json`, each session has the table's fields, `timesCompactions` (the same number, or `null`) and `floor`: the floor you set for that session, in tokens, whatever the advice. `floor` is `null` only when none applies: it is off, or it is a percentage of a trigger that is unknown.

## Options

| Option | Meaning |
|---|---|
| `--projects DIR` | the transcripts' folder (default `~/.claude/projects`) |
| `--ended SESSION` | this session's task has ended; repeatable; the name is the one the table shows without `--anonymise` |
| `--floor FLOOR` | advise compacting from this context on: `off` (default), a number of tokens, or a percentage of the automatic trigger, such as `80%` |
| `--min TOKENS` | advise only over this saving (default 0) |
| `--learn-days DAYS` | read the transcripts changed in the last DAYS days (default 7) |
| `--anonymise` | print no folder name, path or model |
| `--json` | print JSON |
| `--now EPOCH_SECONDS` | use this time as the clock |
| `--help` | print the usage |

Exit status: 0 when it advises, 2 when a folder, a transcript or the config file cannot be read or understood, 64 for a wrong option.

### Set the floor for good

warmline reads its own config file, `~/.config/warmline/config.json` (or `warmline/config.json` under `$XDG_CONFIG_HOME`), when there is one. It never writes it, and never reads or changes Claude Code's settings.

```json
{
  "floor": "80%",
  "models": { "opus-5-6": 250000, "haiku-5-5": "off" }
}
```

Both keys are optional. A floor takes the same three forms as `--floor`:

- `"off"`: no early advice;
- a number of tokens: advise from there. `0` means from the best context;
- a percentage of the session's own automatic trigger. It follows your own compactions and also fits a 1M window, where a fixed number would come early.

`--floor` comes first and then the file is not read. Next comes the session's model, then `"floor"`. warmline ships no floor for any model, because no measurement supports one. The best context already follows each model's cache-read price. An unknown key, an unknown model or a wrong value stops with an error, so that a typing mistake shows.

## What it reads, and what it never does

- It reads `~/.claude/projects/*/*.jsonl` and its own config file, **read-only**. Subagents' transcripts are left out.
- **Nothing leaves your machine**: warmline has no network code, writes no file and has no runtime dependency.
- From each call it keeps the time, the model and the token counts. From each compaction Claude Code marks in the transcript, it keeps the time, whether it was automatic, and the sizes before and after. It also reads the ids of both, only to count each once. The lines that hold them are parsed whole, but message contents are never kept or printed.
- The table shows these columns: **session**, context, growth per call, calls since the last compaction, calls to the automatic compaction, estimated saving, best context, advice.
- **The session column is the transcript folder's name, which can contain your user name and your project's name.** Use `--anonymise` before you share the output: rows become `session-1`, `session-2`..., numbered from the largest context. An error message then hides the path too.

Tests hold each of these: a marker planted in message contents and in a folder name must never be printed, and a scan of the source refuses any import that is not on a short read-only list.

## How the saving is estimated

warmline compares two futures of the session: compact now, or wait for the automatic compaction. After that, both only use automatic compactions.

```
saving = price factor x (
           calls to auto x ( cache-read ratio x (context - after) / 2
                             - (cost + cache-read ratio x auto) x growth / (auto - after) )
           + cache-read ratio x (auto - context) )

calls to auto = (auto - context) / growth per call

best context = after + square root of (2 x (cost + cache-read ratio x after) x growth / cache-read ratio), at most auto
```

- Each call reads the whole context again from the cache, so a smaller context makes every call cheaper.
- Waiting also ends in a compaction. Compacting now does not add one: it brings all of them forward, and the formula charges that share only.
- The **best context** is where compacting every time costs least per call. Below it, waiting a little longer is cheaper.
- **Cache-read ratio** and **price factor** (the model's input price over Opus 5.6's) come from [the published price table](https://platform.claude.com/docs/en/about-claude/pricing), read on 2026-12-26. They are copied into `src/prices.ts` and do not update themselves.
- **auto** is the context at which the automatic compaction happens, **after** the context of the first call after it, and **cost** what a compaction costs besides reading the old context.

A test counts both futures call by call and compares the result with the formula.

### Where auto, after and cost come from

warmline learns them from your own compactions, which Claude Code marks in the transcripts with their sizes. It takes the medians over the compactions of the last 7 days (change it with `--learn-days`): a **recent sample**, not your whole history. Only automatic compactions count for `auto`; manual ones count for the other two. A compaction copied into a resumed session's transcript counts once. Every output says how many transcripts were read, and over how many compactions each constant was learned.

With fewer than 5 compactions, it uses these defaults and says so:

| Constant | Default | Source |
|---|---|---|
| auto | 367,000 tokens | median of 628 automatic compactions |
| after | 100,000 tokens | median of 627 compactions |
| cost | 150,000 to 344,000 tokens | medians of the same 627 compactions |

These are **one user's medians over 7 days**, measured with warmline itself on 2026-12-26 and 27 and rounded to a thousand. They are a starting point for a user with no history, not universal values. What warmline learns from your own compactions always comes first.

**The cost is a range**, because the transcript does not hold the summary or its length:

- the lower end counts no summary at all, only what the first call after the compaction writes to the cache again;
- the higher end adds a summary as long as Claude Code's own size after the compaction, the longest it can be.

The best context is printed as a range for the same reason. The advice and the saving use the higher end, so they lean towards `keep`.

### On real sessions

One user's 22 active sessions, on 2026-12-26, with constants learned from their own compactions:

| `--floor` | `compact now` | `keep` | Estimated saving, all advised sessions |
|---|---|---|---|
| not given (default) | 0 | 22 | none |
| 300,000 | 3 | 19 | 0.16M tokens |
| 0 | 6 | 16 | 0.85M tokens |

This is what each floor gives, for those who ask for one. The three advised at 300,000 were 9 to 19 calls from their automatic compaction, so they had little left to save. This is one user on one day, and the savings are estimates.

## Limits

- **Contexts past 500,000 tokens.** A session counts as a 1M-window one when its context passed 500,000 at its last automatic compaction, or since. The automatic trigger there is learned separately, from at least 5 such compactions. Until then the advice is `unknown`. A session that has never compacted and is still under 500,000 is treated as a standard one, even if its window is larger.
- **No marks, no learning.** Without Claude Code's compaction marks (an older version, for example), warmline uses the defaults. A drop in context alone is not counted as a compaction.
- **Just after a compaction**, before the next call, the table still shows the old context, with 0 calls since the compaction and the advice `keep`.
- **The saving is a long-run average.** A session that ends, or is cleared, before its next compaction saves less than printed. This matters most with `--ended`.
- **Growth is an average** since the last compaction. The next calls can be larger or smaller.
- **Quality is not estimated.** warmline counts tokens only; what a compaction loses is yours to judge.

## Development

Node.js 22.18 or later, and pnpm.

```sh
pnpm check      # types, lint, tests with 100 % coverage
pnpm mutants    # mutation testing: fails on any surviving change
```

CI runs both on every push to `main` and every pull request.

### Test notes

- **The source scan** (`test/source.test.ts`) refuses any import or name in `src` that could reach the network, write a file or start a process. `pnpm test` runs it. The mutation run leaves it out (`vitest.mutants.config.ts`), because Stryker writes its own helper code into every module of `src`, and the scan rightly refuses that code. No mutant is counted as killed by the scan.
- **Mutation testing** changes one small thing at a time in `src` and expects a test to fail. CI fails if any change survives or times out. Many of these changes do not compile under the strict types, and those say nothing about the tests. The proof for `src/errors.ts` is thin: only one of its changes compiles. `src/cli/bin.ts`, which only connects the real clock, folders and output, is left out of both mutation testing and coverage.
- **The tests' verdict rests on the code alone.** They use a fixed clock, fixed file dates and synthetic files, with nothing random in what they check. The dependencies' published advisories change from day to day, so CI looks them up each week, not on a push.
- **Memory of a mutation run**, one worker, summed over its processes: 0.9 to 1.7 GiB. Two runs of nearly the same file differed by about 100 MiB. For `src/cli/run.ts`, smaller line ranges did not lower the peak, but capping each Node.js process's heap did, from about 1.6 to 1.0 GiB. The capped runs of that file had no timeout and no crash: its changes that did not compile all carry a TypeScript error. The cap changes when memory is freed, not which changes are tested: `NODE_OPTIONS=--max-old-space-size=512 pnpm mutants --concurrency 1`.
- **The privacy tests were tried on three planted leaks**: message contents or a compaction mark's other fields printed in the session column, and `--anonymise` printing the folder name. They failed on each, and passed on the untouched code.

Every fixture is synthetic. A test refuses any transcript, home path or session folder name in the tree.

## License

Licensed under either of the [Apache License, Version 2.0](LICENSE-APACHE) or the [MIT license](LICENSE-MIT), at your option.

Unless you explicitly state otherwise, any contribution intentionally submitted for inclusion in this project by you, as defined in the Apache-2.0 license, shall be dual licensed as above, without any additional terms or conditions.
