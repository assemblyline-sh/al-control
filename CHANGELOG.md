# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.12.0] - 2026-12-09

### Added
- The probe's `lines` query takes `counts: false`. It then reads only the definitions and
  returns each line's stations in order and its terminal, without counting any bin. A
  client that reads the bins with `state` in the same call, as control-room does, needed
  the line shape and nothing else, yet paid for a second walk of every bin in the factory.
  On a test factory with 258,856 workpieces in one bin, that walk was 377 ms; the shape
  alone takes under 1 ms.

## [0.11.1] - 2026-12-09

### Fixed
- `--watch` no longer blanks the screen while it reads. It erased the display first and
  then went to read the factory, so the screen stayed empty for as long as the read took.
  On a factory where a read takes 600 ms and the interval is 1 s, the numbers were missing
  for more than half of every tick. The old frame now stays up until the new one is ready,
  and the erase and the new frame are written together.
- The probe samples a bin level across the whole listing instead of its first 3 folders.
  A live factory churns one end of a bin: the conveyor merges a folder in place when one
  of that name is already there, and a station copies a folder into `doing/`, and neither
  is atomic. A folder caught mid-build carries no marker, so three probes at the churning
  end kept reporting the level as unknown and falling back to reading every folder. On a
  working factory that was about one call in five, on bins of 170,000 folders. Five probes
  spread across the level brought it to zero in 20 runs.

## [0.11.0] - 2026-12-09

### Changed
- The probe reads a bin level from a sample instead of statting every folder in it. A bin
  level holds workpieces or sub-bins and never both, as the method already says. A
  workpiece carries `pointer.json`; a sub-bin carries `bin.json` (lib-factory 0.55 writes
  it). `scanBinWorkpieces` reads the first 3 folders, and the first marker it finds
  answers for the level. On a factory holding 609,201 workpiece folders, the full walk
  behind `lines status` fell from 46.4 s to 1.9 s, with byte-identical output. See
  `docs/decisions/0009-a-bin-level-is-homogeneous.md`.
- A level where no sampled folder carries either marker is read in full, as before, and
  warns on stderr naming the bin. A sub-bin made before `bin.json` existed takes that
  path, so it stays correct until the backfill reaches it.
- The `failed` bin is still read in full, because finding an orphan means looking inside
  every folder. A marked sub-bin in a `failed` bin is no longer reported as an orphan.
  `readState` warns when a `failed` bin passes 5,000 folders.

## [0.10.0] - 2026-12-09

### Changed
- The `state` query takes an optional `line`. The probe then reads that line's station
  bins and no others. `al-control lines status <line>` sends it. Reading a bin costs one
  stat per workpiece folder, and a drill-down into one line used to pay for every line in
  the factory. On a factory holding 609,201 workpiece folders the command fell from 43.7 s
  to 0.8 s, with byte-identical output.
- `loadLines(factory, line)` holds only the line the probe read, and adds `all_line_codes`.
  The other lines are left out on purpose: their bins were never read, so returning them
  would read as "nothing there". `all_line_codes` always names every line, so
  `lines status <unknown>` still lists the lines that exist.

## [0.9.0] - 2026-12-05

Simplify stage 9, expand: reads the runtime folder of lib-factory 0.52 and later.

### Changed
- The probe reads the station folders from `.factory/stations/` and the definitions from
  `.factory/factory.json`. A factory not yet restarted on lib-factory 0.52 is still read from
  `temp/stations/` and `.orchestrator/factory.json`.
- The `state` and `factories` queries add `stations_root`; workpiece folder links use it.

## [0.8.0] - 2026-12-04

Simplify stage 7, contract: needs lib-factory 0.50 or later in the factory.

### Removed (breaking)
- The probe no longer reads `.orchestrator/stations/` and `.orchestrator/lines/`: lines and
  stations come only from `.orchestrator/factory.json`, which the factory session writes when
  it starts. `lines show` reads only `auto_drain_enabled`.

## [0.7.0] - 2026-12-04

### Changed
- The probe reads a factory's lines and stations from `.orchestrator/factory.json`, which the
  factory session writes from the orchestrator when it starts (lib-factory 0.50). A factory not
  yet on 0.50 is still read from its `.orchestrator/stations/` and `lines/` files. The `defs`
  and `lines` queries add `source`: `session`, `files` or `none`.
- A line's stations are ordered by `conveyor.from`, not `dependencies`.
- `lines show` shows ENABLED and AUTO-DRAIN instead of DEPENDS ON.

## [0.6.1] - 2026-12-03

### Changed
- `lines show` drops its STEPS column: a station has one config, no steps (lib-factory 0.42).

## [0.6.0] - 2026-12-02

### Removed (breaking)
- `lines show` and `workpieces clear` read a station's conveyor from `conveyor.from` only, no
  longer from a `lib-factory:move_files` step (removed in lib-factory 0.40.0). `lines show`
  drops its MODE column.

## [0.5.0] - 2026-12-02

### Added
- A station's `conveyor.from` counts as a conveyor: `lines show` lists it under Conveyors, and
  `workpieces clear` skips the bins it drains.

## [0.4.1] - 2026-11-05

### Changed

- The move from `~/.assemblyline` to `~/.al` no longer leaves a symlink at the old path. Update
  al-control, al-orc and control-room together. (decision 0008)

## [0.4.0] - 2026-11-05

### Changed

- The config root is `~/.al`, not `~/.assemblyline`. The first run moves the folder and leaves a
  `~/.assemblyline` symlink for tools not yet updated. On a long home path this also keeps the SSH
  socket under the macOS limit (decision 0007).

### Fixed

- SSH no longer fails with "too long for Unix domain socket" on a long home path. Sockets are named
  by a 12-character hash of the host's alias instead of ssh's 40-character `%C`, and the length
  check counts the 17 characters ssh adds to its temporary socket. Sharing now works for home paths
  up to 54 characters and is skipped beyond that.

## [0.3.1] - 2026-10-21

### Fixed
- Factories started on a remote host now get the PATH of a normal ssh session: pm2 runs in
  the user's login shell, so `~/.profile` adds `~/.local/bin` and the like. Before, a
  factory step calling `claude` (or anything in `~/.local/bin`) failed with ENOENT.
- `procs restart` passes `--update-env`, so a restart picks up the current environment
  instead of the one saved at the first start.
- `procs start` and `procs restart` run `pm2 save`, so the host brings the factory back
  after a reboot.

## [0.3.0] - 2026-10-19

The first npm release after 0.1.0; it includes 0.2.0.

### Added
- Probe query `lines`: every line's stations in order, terminal, live bin counts, orphan counts
  and summary, with no workpiece ids. The probe now holds the line model (station order,
  terminal, summary); the CLI imports it instead of keeping a copy (decision 0006).
- `@assemblyline/al-control/probe` export, so an app that bundles the probe can vendor it and
  byte-check its copy against a pinned version.

### Changed
- `lines status` with no line uses the `lines` query: same output, a fraction of the data over
  SSH.

## [0.2.0] - 2026-10-19

### Added
- `-f <path>`: name a factory by its folder. `-f .` is the factory you're in, on this machine,
  with no config needed; a configured local factory at that path keeps its name and `keep`
  bins. With `--host`, the path is on that host.
- `workpieces requeue --bin STATION/failed` or `requeue <id>`: move failed workpieces (or one
  failed or done workpiece) back to their station's input. Dry run unless `--yes`.

## [0.1.0] - 2026-10-19

First release as `@assemblyline/al-control`, forked from `fob-factory` 0.1.0 (FinOpsBricks).
The history starts fresh here.

### Changed
- **BREAKING:** package `@assemblyline/al-control`, binary `al-control`.
- **BREAKING:** config at `~/.assemblyline/al-control/config.yml` (override with
  `AL_CONTROL_CONFIG_DIR`); each host lists `factories:`. SSH connection sockets live in the
  same folder.
- **BREAKING:** `-f/--factory` names the factory (was `-w/--worker`); `factories list` (was
  `workers list`). Debug output with `AL_DEBUG=1`.
- **BREAKING:** works on factory repos built on `@assemblyline/lib-factory`: process
  detection, `procs start`, and the conveyor guard on `workpieces clear`
  (`lib-factory:move_files`). The probe returns the factory's `.orchestrator/factory.json`.

### Fixed
- The conveyor guard on `workpieces clear` (and `lines show`) reads `move_files` steps that
  use a `moves` array, not only a single `source_bin`; fob-factory missed those and would
  offer their source bins for clearing.

### Carried over from fob-factory
- Hosts, local or over SSH with a piped probe (nothing installed on the host).
- `lines`, `stations status`, `workpieces list/show/watch/count/errors/cat/open/clear`,
  `procs list/start/stop/restart/logs/monit`, `config show`, `--json`, `--watch`.
- Guarded `workpieces clear` of `done` and finished output only: dry run unless `--yes`,
  `keep` bins, conveyor-fed bins skipped, and the probe re-checks every folder.
- Probe queries `counts` and `requeue`.
