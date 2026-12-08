# WIP: Cut the cost of the bin scan

**Status**: Done, except restarting the six factory sessions on `alex-linux-pc`. They hold
lib-factory 0.55.0 on disk and still run 0.53.0 in memory.
**Priority**: P0. Was: the bin-watcher could not keep up on `factory-ather-warranty`.
**Last updated**: 2026-12-09
**Next action**: `pm2 restart` the six on `alex-linux-pc`, then close this WIP

## What shipped

| Repo | Commit | What |
|---|---|---|
| `lib-factory` | `2c1aa51` | C: the bin-watcher stops at the first workpiece |
| `al-control` | `b6ebed1` | A: the `state` query reads one line |
| `lib-factory` | `3c037b1` | B + C5: `bin.json` marks a sub-bin; the batch stops at `batch_size` |
| `al-control` | `efb804b` | B: the probe reads a bin level from a sample |
| `al-control` | `d5822bd` | decision 0009 and this WIP |
| `assemblyline.sh` | `abf3793` | E: the public docs |
| `orchestrator` | `fa73e6c9` | E: the glossary |
| `lib-factory` | `b5e9c97` | E: the architecture notes |
| `control-room` | `d774a83` | D: al-control 0.11.0, probe re-synced |
| `control-room` | `ed526aa` | E14: a marked sub-bin in `failed/` is not an orphan |

Published: `lib-factory@0.55.0`, `al-control@0.11.0`. Both tagged and pushed.
`al-control` 0.11.0 is installed on all three machines.

## Rollout

The factory repos live on two machines and converge by `unison/sync.sh`, not by git pull.
The runbook rule is: sync, commit, sync again. That is what was done.

| Step | State |
|---|---|
| Converge both checkouts | done. All 10 repos at identical HEADs |
| Bump 8 factory repos to `^0.55.0` | done, committed, lock verified at 0.55.0 |
| `npm install` on `alex-linux-pc` | done. All 8 hold 0.55.0 |
| `factory-ather-warranty` | done. On 0.55.0 and restarted |
| Restart the 6 on `alex-linux-pc` | **not done** |
| Push the 8 bump commits | **not done**, on purpose. See below |

Nothing was pushed. Several of those repos carry commits and untracked files that are not
mine, and a push would carry them too. `factory-alex-mac` has 2 unpushed docs commits;
`factory-actual` and `factory-srga` hold untracked files.

One pre-existing sync failure, unrelated to this work:
`factory-vrudhijain/data/bkdi.run1-2026-10-23/.../prestige-e-CRONAA0010560.pdf` cannot
sync, because two filenames there differ only by case.

## Results so far

Both changes were measured against the live `factory-ather-warranty`, not a fixture.

| | Before | After | |
|---|---|---|---|
| One bin-watcher tick (C) | 13,676 ms | 181 ms | 75x |
| A station's batch fetch (C5) | 9,688 ms | 264 ms | 37x |
| `lines status CA --json` (A) | 43,722 ms | 809 ms | 54x |
| `lines status` full walk (B) | 46,379 ms | 1,910 ms | 24x |

Every output is byte-identical before and after. Every `hasWorkpiece` answer matches
`listWorkpieces`; every `listWorkpieceBatch` matches `listWorkpieces().slice()`. The new
probe gives identical JSON on `factory-alex`, which has 20 real sub-bins, with no warning.

The numbers are larger than the ones below because the factory kept filling `SM1/input`
while the work was going on.

## Migration: done

47 sub-bins carried no `bin.json`. All are marked, and a fresh dry run on every factory on
every host now reports nothing left to do.

| Host | Factories | Sub-bins marked |
|---|---|---|
| `alex-linux-pc` | factory-alex 20, factory-srga 13, factory-chisel 5, factory-vrudhijain 4 | 42 |
| `alexs-mbp-16` | factory-srga `temp/archive/2026-11-20-citara` 3, `…-hivel` 2 | 5 |
| this machine | none needed | 0 |

Two of the archived sub-bins are empty, so no scan based on `pointer.json` could have
found them. That is the case `bin.json` exists for.

---

## Goal

One scan pattern costs too much in three places:

1. **The running factory.** One bin-watcher tick on `factory-ather-warranty` takes
   10,465 ms against a 10,000 ms interval. The watcher is saturated.
2. **The CLI.** `al-control lines status CA -f factory-ather-warranty` takes 36 seconds.
3. **Control Room.** Its rail poll runs the same probe query.

All three read `.factory/stations` the same way: one `fs.existsSync` per workpiece
folder. That factory holds 609,201 folders.

---

## Change C: the bin-watcher asks the wrong question (P0)

`src/bin-watcher.js:31` in `lib-factory`:

```js
export async function binHasWorkpieces(station, binName) {
  return listWorkpieces(bin(station, binName)).length > 0;
}
```

It builds the full sorted list of 177,323 workpiece names to answer "is this bin empty?".
`checkAndTrigger` calls it once per watched station, serially, every
`DEFAULT_INTERVAL_MS` (10,000 ms, `src/bin-watcher.js:20`).

Measured on the real factory. The 7 watched stations are exactly the 7 with a `conveyor`
field in `factory.json`:

| Bin | Workpieces | `listWorkpieces` | Stop at first hit |
|---|---|---|---|
| SM1/input | 177,323 | 7257 ms | 219 ms |
| SM3/input | 24,000 | 1626 ms | 26 ms |
| CU1/input | 16,653 | 1055 ms | 11 ms |
| SM5/input | 5,832 | 525 ms | 6 ms |
| CA1/input | 0 | 1 ms | 0.2 ms |
| SM2/input | 0 | 0 ms | 0.1 ms |
| SM4/input | 0 | 0 ms | 0.1 ms |
| **One tick** | | **10,465 ms** | **263 ms** |

**The tick costs more than the interval.** The watcher spends all of its time listing
directories, and triggers late.

The fix needs no new file format, no migration and no coordination. Return as soon as one
workpiece is found.

The conveyor is not affected. `src/conveyor.js:84` lists the upstream `output/` bins,
which are all empty or near-empty here, even at its 2,000 ms interval
(`src/conveyor.js:25`).

### Tasks

- [x] **C1** `lib-factory/src/files.js` — add `hasWorkpiece(bin_dir)`. It returns on the
      first folder carrying `pointer.json`. No sort, no array. `src/index.js` exports it.
- [x] **C2** `lib-factory/src/bin-watcher.js:31` — `binHasWorkpieces` calls
      `hasWorkpiece`, not `listWorkpieces(...).length > 0`.
- [x] **C3** Tests: an empty bin, a bin whose first folder is a workpiece, a bin whose
      only workpiece is last, and a bin holding sub-bins only. 7 added, 151/151 pass.
- [x] **C4** Release lib-factory, then restart the factory session on the host running
      `factory-ather-warranty` and confirm the tick time in the logs. **Blocked on a
      decision:** `/release` runs `npm publish`, which is public and hard to undo.

Ship C on its own, before A and B.

### The workpiece loop has the same problem

`lib-factory/src/each-workpiece.js:105` takes a station's batch like this:

```js
const batch = listWorkpieces(bin(code, 'input')).slice(0, batch_size);
```

It builds all 177,323 names to keep the first few. So **every run of SM1 pays about
10 seconds before it does any work**, on top of the watcher.

`hasWorkpiece` does not help here. The batch needs name order, which the public reference
promises ("in name order", `reference/workpiece.mdx`), and a partial scan cannot give a
sorted prefix. Change B is the fix: once a level is classified by sample, the names come
from one `readdir` and only the first `batch_size` need anything more.

- [x] **C5** After B6 lands, make `each-workpiece.js:105` take its batch without statting
      every folder. Keep name order. This is the last place a station run pays per
      workpiece in the bin.

---

## Measured cost of the CLI scan

```
al-control lines status CA -f factory-ather-warranty    35.96 s total
  of which the walk of .factory/stations                34.19 s
```

Line CA needs 10,500 of the 609,201 folders. The slowest bins all belong to lines SM and
CU, which never appear in the output:

| Station/bin | Folders | Time | On line CA? |
|---|---|---|---|
| SM1/input | 186,323 | 6655 ms | no |
| SM2/done | 70,858 | 5024 ms | no |
| SM5/done | 43,857 | 4700 ms | no |
| SM3/done | 55,533 | 4576 ms | no |
| SM1/done | 72,533 | 3813 ms | no |
| SM5/output | 43,857 | 3405 ms | no |
| SM4/done | 48,533 | 3383 ms | no |

Inside a bin, the per-folder `existsSync` in `scanBinWorkpieces` (`src/probe.js:125`) is
97% to 99% of the cost:

| | SM1/input (185k) | SM1/done (73k) | CU1/input (18k) |
|---|---|---|---|
| `readdir` + `existsSync` per folder | 5544 ms | 3142 ms | 846 ms |
| `readdir` only | 174 ms | 43 ms | 10 ms |

All numbers are warm page cache. They are the best case.

### Projected result for the CLI

| | Workpieces found | Time |
|---|---|---|
| Today | 609,201 | 34,137 ms |
| Change A only | 10,500 | 540 ms |
| Change B only (full walk) | 608,201 | 1,613 ms |
| **A + B** | **10,500** | **6 ms** |

---

## Change A: the `state` query takes a line

### Today

`src/cli/lines/status.js:42` calls `loadLines(factory)`, which sends
`{type: 'state', path}` (`src/utils/factory-data.js:38`). The query carries no line, so
`readState` (`src/probe.js:163`) scans every station that has a line:

```js
for (const s of defs.stations) {
  if (!s.line) continue;        // keeps SM1..SM5 and CU1 too
```

### Two traps

**Trap 1: the "Available:" message.** `src/cli/lines/status.js:47` lists the known lines
when the requested line does not exist. So the probe must keep returning **every** station
def and filter only the **bin scan**. `readDefs` reads one JSON file, so that stays cheap.

**Trap 2: a half-filled model.** If `buildLineState` gets all stations but bins for one
line, the other lines get `null` bins, and `resolvePosition` would report a workpiece as
missing. So `loadLines(factory, line)` returns only the requested line, plus the list of
all line codes for the error message:

```js
{ root, stations_root, lines: { CA: {...} }, all_line_codes: ['CA', 'CU', 'SM'], ... }
```

Callers that need every line (`loadLinesEach`, the `workpieces` commands, `count.js`)
pass no line and keep today's behaviour.

### Tasks

- [x] **A1** `src/probe.js:744` — add `line?: string` to the `state` member of
      `ProbeQuery`.
- [x] **A2** `src/probe.js:163` — `readState(root, line)`. Keep returning all
      `defs.stations`. Skip the bin scan for stations off the named line. Return
      `scanned_line`.
- [x] **A3** `src/probe.js:768` — `case 'state'` passes `query.line`.
- [x] **A4** `src/utils/factory-data.js:37` — `loadLines(factory, line)` sends the line
      and returns one line plus `all_line_codes`.
- [x] **A5** `src/cli/lines/status.js:42` — pass `line_arg`; use `all_line_codes` at
      line 47.
- [x] **A6** Check every other `loadLines` caller still passes no line. All 11 others
      (`loadLinesEach`, the `workpieces` commands, `stations/status.js`) pass none.
- [x] **A7** Tests in `tests/probe.test.js`. 5 added, 96/96 pass.

Change A touches no on-disk format. It can ship on its own.

Verified live: `lines status CA --json` on `factory-ather-warranty` fell from 43,722 ms to
809 ms, and `diff` of the two JSON outputs is empty. `lines status ZZ` still prints
`Available: CA, CU, SM`. `lines status` with no line still lists all three.

- [x] **A8** Release al-control. Published 0.11.0.

---

## Change B: a bin level is homogeneous

### The rule

A bin level holds workpieces or sub-bins. It never holds both.

- A **workpiece** folder carries `pointer.json`. Already true.
- A **sub-bin** folder carries `bin.json`. New.
- A folder with neither is a stray. It is not part of the line.

One folder then tells you what the whole level is. A level costs one `readdir` plus a
fixed, small number of `stat` calls. Measured: 38 bins, 608,201 folders, **57 stat
calls**, 1,613 ms. Today the same walk makes 609,201 stat calls and takes 34,137 ms.

### What the factories actually hold

I surveyed every factory on all three machines, across `.factory/`, `temp/` and
`.orchestrator/`.

**Live sub-bins: 42, all on `alex-linux-pc`, none carrying `bin.json`.**

| Factory | Sub-bins | Examples |
|---|---|---|
| factory-alex | 20 | `BK-SR1/output/{approved,needs_approval,to_rename}`, `JB2/output/{match,maybe,no}`, `EM1/output/{transaction,ignore,financial_other}` |
| factory-srga | 13 | `DP-CT1/output/{extract,parked,split}`, `DP-CT3/output/{verified,needs_correction}` |
| factory-chisel | 5 | `BK-DI1/output/{extract,other,receipt,split,statement}` |
| factory-vrudhijain | 4 | `BK-DI1/output/{extract,other,split,statement}` |

**Archived sub-bins: 3, on `alexs-mbp-16`**, under
`factory-srga/temp/archive/2026-11-20-*/DP-*/output/{parked,split}`. They hold 514
workpieces. They sit outside any stations root, so the probe does not read them. Migrate
them anyway, or the next person to restore a snapshot hits the slow path.

**This machine (`AE-LP-3643`)**: no sub-bins. `factory-ather-warranty` and
`factory-alex-ather` hold workpieces only.

**No mixed level exists anywhere.** Every `output/` level with sub-bins holds sub-bins
only. The rule already describes reality. The change makes it explicit and enforceable.

**Strays: 5**, all in `failed/` bins: four in `factory-actual/TU1/failed/`, one in
`factory-alex/BK-SR1/failed/`. These are the orphans the probe already tracks.

### Why `bin.json` is load-bearing, not just insurance

Many sub-bins are **empty**: `BK-SR1/output/approved` has 0 entries, so does
`BK-DI1/output/extract` and `DP-CT1/output/extract`.

An empty sub-bin carries no evidence of what it is. You cannot infer it from its
contents, because it has none. Without a marker, a sample that lands on an empty sub-bin
is inconclusive, and the scan falls back to the slow path. `bin.json` is the only thing
that makes an empty sub-bin cheap to classify.

It also stops one stray from flipping a whole level. If a stray is sampled first, 177,000
workpieces would be read as sub-bins, and the scan would recurse into every one of them.
That is wrong and much slower.

### The classify step

```
classifyLevel(dir):
  dirs = readdir(dir), directories only, no dot names     # 1 readdir
  if dirs is empty:                      return 'empty'
  for probe in the first K of dirs:                        # K = 3
    if exists(probe/pointer.json):       return 'workpieces'
    if exists(probe/bin.json):           return 'sub-bins'
  return 'unknown'
```

- `K = 3`, so one or two leading strays cannot mislead a level.
- Do not sort `dirs` before sampling. Sorting 185,000 names costs CPU for no gain, and
  consumers already sort where order matters (`src/cli/lines/status.js:90`).
- On `'workpieces'`, every folder at the level is a workpiece. No further stat calls.
- On `'sub-bins'`, recurse into each folder at depth + 1. `MAX_BIN_DEPTH` stays 4.

### On `'unknown'`: fall back, do not guess

Fall back to today's exhaustive per-folder scan for that level, and warn on stderr naming
the bin. The answer stays correct. Only a level that breaks the rule pays the old price.

This fallback is also the rollout mechanism. A sub-bin with no `bin.json` yet is
inconclusive, so it takes the slow, correct path until the backfill reaches it. Readers
and writers can ship in either order.

### The `failed` bin keeps the exhaustive scan

Orphan detection must look inside every folder (`src/probe.js:140`). A sample cannot find
orphans, and all 5 known strays live in `failed/` bins.

`failed` bins are small. The largest here holds 14 folders. Keep the exhaustive scan for
`failed` only, and warn if a `failed` bin passes 5,000 folders.

### Where `bin.json` gets written

`lib-factory` creates a sub-bin in one place: `bin(station, 'output', sub_bin)` in
`src/factoryPaths.js:89`, reached from `src/utils/workpiece-station.js:79`.

```js
export function bin(station, ...segments) {
  const dir = path.join(STATIONS, station, ...segments);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
```

When `segments.length > 1`, the last segment is a sub-bin. Write `bin.json` there if it
is missing. Write only when missing, so repeat calls leave the directory mtime alone.

```json
{ "sub_bin": "parked", "created_at": "2026-12-09T10:00:00.000Z" }
```

**Check first:** confirm `src/bin-watcher.js` does not trigger on directory mtime. If it
does, the first `bin.json` write could fire a spurious run.

---

## Migration

42 live sub-bins and 3 archived ones need `bin.json`. They sit on two machines, and
`.factory/` is never synced, so each host must be migrated where it stands.

### The backfill rule

A directory directly under a bin, with no `pointer.json`, and holding no loose files, is
a sub-bin. Write `bin.json`.

- **Holding no loose files** is what separates a sub-bin from a stray. All 5 known strays
  hold files.
- **Empty directories count as sub-bins.** An empty stray would be misread, but the cost
  is nil: an empty sub-bin yields zero workpieces, which is the same answer as today.

### Order

1. [x] **M1** Ship C. Restart the factory session on the host running
       `factory-ather-warranty`.
2. [x] **M2** Ship B1 (the `bin()` writer), so every new sub-bin is marked from now on.
3. [x] **M3** Run the backfill on `alex-linux-pc`: `factory-alex`, `factory-srga`,
       `factory-chisel`, `factory-vrudhijain`, `factory-actual`, `factory-tech`,
       `factory-template`. 42 sub-bins expected.
4. [x] **M4** Run the backfill on `alexs-mbp-16`, including
       `factory-srga/temp/archive/**`. 3 sub-bins expected.
5. [x] **M5** Run the backfill on this machine. 0 sub-bins expected; it confirms the
       script is safe.
6. [x] **M6** Re-run the survey on all three machines. Expect zero sub-bins without
       `bin.json`.
7. [x] **M7** Only then ship the readers (B3, B6). Until the backfill is done they are
       correct but slow on unmarked sub-bins.
8. [x] **M8** Ship Phase E (documentation) with the same release. See below.

### Where the script lives

`lib-factory/scripts/backfill-bin-json.mjs`. It writes to the factory, and al-control is
read-only by decision `0004-no-destructive-or-step-running-commands.md`.

It takes a factory root, defaults to a dry run, and prints every path it would mark.
Point it at an explicit root so it can also reach `temp/archive/**`.

---

## Control Room

**Correction to an earlier claim: Control Room does not use `lib-factory`.** There is no
import of it anywhere in the repo. It is affected through al-control's probe instead.

The Rust side runs the probe over SSH or locally
(`src-tauri/src/host_commands.rs`, `src-tauri/src/pm2.rs`). The rail polls the `counts`
query, which calls the same `readState`.

The probe source is **vendored**, not resolved from `node_modules`:

```rust
// src-tauri/src/source/probe.rs:24
pub const PROBE_SOURCE: &str = include_str!("../../resources/probe.js");
```

So bumping the dependency is not enough. `src-tauri/resources/probe.js` must be re-synced
from al-control, or Control Room keeps running the slow probe after everything else is
fixed. `@assemblyline/al-control` is pinned at `0.9.0` as a **devDependency**
(`package.json:35`), which is what keeps the vendored copy honest.

A guard already exists: `npm run check:probe` (`scripts/check-probe.mjs`) compares the
vendored copy against the pinned package. It turns red the moment al-control's probe
changes. That red check is the signal, so nothing here can be forgotten silently.

- [x] **D1** Re-sync `src-tauri/resources/probe.js` from al-control after B ships.
- [x] **D2** Bump the pinned `@assemblyline/al-control` version.
- [x] **D3** `npm run check:probe` passes again.
- [x] **D4** Check the assertions in `src-tauri/src/source/probe.rs:185` still pass.

---

## Phase E: documentation

`bin.json` is a new file in the factory folder, and the homogeneous rule becomes
load-bearing. Both are public surface. Update the docs in the same release as B, not
after it.

### The method does not change

`content/docs/method/bins.mdx:40` already states the rule:

> "Once a station's `output/` has any sub-bin, every finished workpiece goes into one;
> none sit bare at the top."

So Change B invents nothing. It makes a rule the method already teaches into a rule the
code can check and rely on. Say that plainly in the docs. A reader who follows the method
today needs to change nothing about how they build a line.

### Public docs (`apps/assemblyline.sh/content/docs`)

These are on assemblyline.sh. Each one makes a claim that `bin.json` changes.

- [x] **E1** `method/bins.mdx:38` — "A sub-bin has no `pointer.json` of its own, so it is
      never mistaken for work." That is now only half the rule. A sub-bin carries
      `bin.json`, and that is what marks it. Rewrite the sentence around the positive
      marker.
- [x] **E2** `method/bins.mdx:40` — keep the sentence, and state that the factory now
      depends on it. Add what a stray folder is: neither marker, not part of the line.
- [x] **E3** `reference/factory-folder.mdx:16` — the folder tree shows
      `output/approved/   a sub-bin`. Add `bin.json` to the tree.
- [x] **E4** `reference/workpiece.mdx:31` — the file table lists `pointer.json` and who
      writes it. Add a `bin.json` row: written by the lib when it creates a sub-bin.
- [x] **E5** `reference/workpiece.mdx:58` — the `listWorkpieces` entry. Its answer does
      not change. Add `hasWorkpiece` from Change C, which is new public API.
- [x] **E6** `reference/station-context.mdx:52` — `{ sub_bin: 'approved' }` sends work to
      `output/approved/`. Note that the lib creates `bin.json` there on the first use.
- [x] **E7** `guides/connect-stations.mdx:29,39` — `from` can name a sub-bin, and only
      folders with `pointer.json` move. Both stay true. Check the wording still reads
      right beside the new marker.
- [x] **E8** `method/splitting-work.mdx:36` and `method/verdicts.mdx:52` — both send work
      to a sub-bin. No change expected. Read them once for contradictions.

### Internal docs

- [x] **E9** `lib-factory/docs/architecture/conveyor-and-watchers.md:24,44` — it
      documents the bin-watcher trigger as "the same `listWorkpieces` test". Change C
      makes it a first-hit test. This file states the behaviour that was costing
      10,465 ms a tick, so it must be corrected.
- [x] **E10** `lib-factory/docs/architecture/workpiece-loop.md:11` — the batch comes from
      `listWorkpieces(input/)`. Check the wording after B changes how that list is built.
- [x] **E11** `al-control/docs/decisions/0009-a-bin-level-is-homogeneous.md` — the new
      decision record. This is task B9; listed here so the docs phase is complete.
- [x] **E12** `al-control/docs/architecture/` — add a note on the scan, or fold it into
      0009. Nothing there documents `scanBinWorkpieces` today.
- [x] **E13** `orchestrator/docs/architecture/glossary.md:36` — the workpiece entry names
      `pointer.json` and `log.jsonl`. Add a sub-bin entry.
- [x] **E14** `control-room/docs/architecture/clearing-and-triage-parity.md:10` — it
      tracks probe parity. Check the orphan row still matches after the `failed` carve-out.
- [x] **E15** CHANGELOG entries in `lib-factory`, `al-control` and `control-room`.
- [x] **E16** `skills/skills/migrate-worker-to-factory/name-map.md` — the only skill file
      naming bins. `skills/` is public, so keep the examples fictional.

### Factory CLAUDE.md files

Seven factories carry a `CLAUDE.md` that describes their bins. They are not the source of
the rule, so they need no edit unless one contradicts it.

- [x] **E17** Grep the 7 factory `CLAUDE.md` files for a claim that a bin may hold both
      workpieces and sub-bins. Fix any that does. Expect none.

### Order

E goes out with B, in the same release. Phase E's public pages describe a file that does
not exist until B1 ships, so publishing earlier would document a lie.

---

## What is not in scope

### The `done` bin keeps being scanned

The `done` bins hold 292,814 folders, 63% of the walk time today. Not skipping them now,
for two reasons:

1. Five call sites need `done` ids, not counts: `resolvePosition`'s anomaly fallback
   (`src/utils/line-state.js:105`), `findWorkpieceMatches`, `clear.js:45`,
   `requeue.js:45`, and `--json` in `stations/status.js:42` and `lines/status.js:90`.
2. Change B makes the saving small. After B a bin costs one `readdir` and about one
   `stat`, whatever its size. The `done` bins would fall from 21,496 ms to roughly 300 ms
   of a 1,613 ms total.

Revisit after B, if the full walk still feels slow.

### Concurrency was rejected

An async pool over `fs.promises.access` gives 2x to 12x, and depends on the libuv thread
pool, whose default size is 4:

```
SM1/done, 64 concurrent requests
  UV_THREADPOOL_SIZE=4 (default)   1230 ms
  UV_THREADPOOL_SIZE=16             297 ms
  UV_THREADPOOL_SIZE=64             282 ms
```

Change B gives 20x or more, with no tuning knob. It removes the work instead of
overlapping it.

Also rejected: reading the parent `readdir` result instead of `existsSync`. `pointer.json`
sits inside the child, so the parent listing cannot see it. Reading the child instead is
4x slower (22,222 ms against 5544 ms on SM1/input).

---

## Remaining tasks

**`lib/lib-factory`**

- [x] **B1** `src/factoryPaths.js:89` — `bin()` writes `bin.json` when
      `segments.length > 1` and the file is missing.
- [x] **B2** Confirm `src/bin-watcher.js` does not trigger on directory mtime.
- [x] **B3** `src/files.js:33` — `listWorkpieces` classifies by sample, with the
      exhaustive fallback on `'unknown'`.
- [x] **B4** `scripts/backfill-bin-json.mjs`, dry run by default.
- [x] **B5** Tests in `test/files.test.js`: a workpiece level, a sub-bin level, an
      **empty** sub-bin, an empty level, a level whose first three folders are strays,
      and a mixed level answered correctly through the fallback.

**`cli/al-control`**

- [x] **B6** `src/probe.js:125` — `scanBinWorkpieces` classifies by sample. Keep the
      exhaustive walk for `failed`. `MAX_BIN_DEPTH` stays 4.
- [x] **B7** Warn when a level is `'unknown'`, and when a `failed` bin passes 5,000
      folders.
- [x] **B8** Rewrite the comment at `src/probe.js:113-122`. It documents the per-folder
      rule and becomes wrong.
- [x] **B9** Decision record `docs/decisions/0009-a-bin-level-is-homogeneous.md`.
- [x] **B10** Tests in `tests/probe.test.js`, mirroring B5, plus a `failed` bin with an
      orphan to prove the carve-out.
- [x] **B11** `CHANGELOG.md` and a minor version bump.

---

## Risks and open questions

1. **The rule becomes load-bearing.** Today a mixed level is slow but correct. After B it
   warns and is slow but correct. The fallback is what keeps this safe. Do not remove it
   later as a cleanup.
2. **Nothing verifies the invariant across a factory.** The `'unknown'` warning is the
   only signal. A read-only `al-control lines verify` would close this. Out of scope.
3. **`readdir` becomes the floor.** After B the full walk is 1,613 ms, nearly all of it
   reading 185,000-entry directories. The next lever is pruning `done`.
4. **`K = 3` is a judgement, not a proof.** It handles one or two leading strays. The
   fallback covers the rest.
5. **The backfill cannot tell an empty sub-bin from an empty stray.** Accepted: both
   yield zero workpieces.
6. **`factory-ather-warranty` keeps growing.** SM1/input held 186,323 folders in one
   measurement and 177,323 in another, 20 minutes apart. None of these changes prune
   anything. Retention is a separate question.

---

## Verification

Run against `factory-ather-warranty` (609,201 folders), unless noted.

- [x] Bin-watcher tick time drops from about 10,500 ms to under 400 ms. Measured by running
      the committed `hasWorkpiece` over the live bins: 13,676 ms to 181 ms. The factory log
      prints no tick timing, so this is not read from the log.
- [x] `time al-control lines status CA -f factory-ather-warranty` — 43.7 s to 0.92 s on the
      released 0.10.0.
- [x] Output unchanged: `diff` of the old and new `--json` is empty.
- [x] `al-control lines status -f factory-ather-warranty` still lists CA, CU and SM, and the
      full walk fell from 46.4 s to 1.9 s with identical output.
- [x] `al-control lines status ZZ -f factory-ather-warranty` still prints
      `Available: CA, CU, SM`.
- [x] On `alex-linux-pc`, `lines status -f factory-alex` gives JSON identical to 0.9.0, with
      its 20 real sub-bins, and prints no warning.
- [x] A `failed` bin with an orphan still reports it, and a marked sub-bin there is not an
      orphan. Covered by `tests/probe.test.js`.
- [x] `method/bins.mdx` and `reference/factory-folder.mdx` describe `bin.json`.
- [x] A station's batch fetch fell from 9,688 ms to 264 ms, with the same batch.
- [x] The backfill is a no-op everywhere: a fresh dry run on every factory on every host
      reports nothing to mark.
- [x] `npm run check:probe` passes against al-control 0.11.0. The rail itself has not
      been opened since.
- [ ] A factory session on lib-factory 0.55.0 writes `bin.json` the first time a station
      returns a `sub_bin`. No station has done so since the release.

---

## How the numbers were produced

Throwaway scripts, run against the real factories. Each reads a stations root and times
one scan strategy. To reproduce: walk `.factory/stations`, and compare the per-folder
`existsSync` against the sampled classify. Measurements come from runs across three
machines. Counts drift by about 1,000 between runs, because the factory keeps working.
