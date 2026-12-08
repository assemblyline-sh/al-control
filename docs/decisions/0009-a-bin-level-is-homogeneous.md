# 0009 — A bin level holds workpieces or sub-bins, never both; the probe reads a sample.

- **Status:** Accepted — 2026-12-09.
- **Decider(s):** Alex
- **Reversibility:** Two-way door. The fallback keeps the old behaviour available per level.
- **Scope:** how `scanBinWorkpieces` decides what a bin level holds

## Decision

A bin level holds workpieces or sub-bins. It never holds both. A workpiece carries `pointer.json`. A sub-bin carries `bin.json`, which lib-factory's `bin()` writes. A folder with neither is a stray and is not part of the line.

`scanBinWorkpieces` reads the first 3 folders of a level. The first marker it finds answers for the whole level. A level where no sampled folder carries either marker is `unknown`: the probe then reads every folder, as it always did, and warns on stderr naming the bin.

The `failed` bin keeps the exhaustive read. Orphan detection has to look inside every folder, and a sample cannot find one. `readState` warns when a `failed` bin passes 5,000 folders, because that read grows with the bin.

## Why

- **The cost was per workpiece, not per bin.** `factory-ather-warranty` holds 609,201 workpiece folders. One `fs.existsSync` each made `lines status` take 46.4 s, and 97% to 99% of that was the per-folder stat, not the `readdir`. Reading a sample takes the same walk to 1.9 s with byte-identical output.
- **The method already requires it.** [Bins](https://assemblyline.sh/docs/method/bins) says "Once a station's `output/` has any sub-bin, every finished workpiece goes into one; none sit bare at the top." This writes that rule down on disk instead of inventing one. A survey of every factory on three machines found no level that mixes them.
- **An empty sub-bin has no other evidence.** 2 of the 5 sub-bins in the `factory-srga` archives hold nothing. Without a marker, nothing separates them from a folder left behind by accident, so a sample that lands on one learns nothing. `bin.json` is what makes them cheap to place.
- **A stray must not speak for a level.** Sampling 3 folders means one or two strays cannot flip 177,000 workpieces into sub-bins, which would be both wrong and far slower than the scan it replaced.

## Rejected

- **Run the per-folder stats concurrently.** Measured at 2x to 12x, against 24x here, and it depends on `UV_THREADPOOL_SIZE` (4 by default). It overlaps the work instead of removing it.
- **Read the parent `readdir` result instead of `existsSync`.** `pointer.json` sits inside the child, so the parent listing cannot see it. Reading the child instead measured 4x slower.
- **Stop reading the `done` bin.** It is 63% of the walk time, but five call sites need its ids, and after this change a bin costs about one stat whatever its size. Worth revisiting only if the walk gets slow again.
- **Infer a sub-bin from "holds only folders".** That cannot place an empty sub-bin, and it reads a stray empty folder as one.

## Consequences

- **The rule becomes load-bearing for the count.** A level that mixes workpieces and sub-bins, where a workpiece is sampled first, reports the sub-bin folders as workpieces. The count is then wrong. Nothing is moved or deleted: `remove` and `requeue` check `pointer.json` on the folder itself before touching it, so a mis-read folder is refused.
- **lib-factory does not rely on this.** Its readers decide what moves, so they stay exact and reach their answer by reading as few folders as they can: `hasWorkpiece` stops at the first hit, `listWorkpieceBatch` stops once it has the batch.
- **Sub-bins made before `bin.json` take the slow path** until `scripts/backfill-bin-json.mjs` reaches them. They stay correct meanwhile, so readers and writers can ship in either order.
- **Nothing checks the rule across a factory.** The `unknown` warning is the only signal. A read-only `lines verify` would close that gap.
