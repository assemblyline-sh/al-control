# Probe Does I/O, Client Does Logic

Every read of a host's filesystem or process table — and the writes, `remove` and `requeue` — goes through `src/probe.js`. So does the line model (station order, terminal, per-line summary), so every client gets the same answer. Positions and formatting run on the client.

## Where lines and stations come from

The probe reads them from the factory's `.factory/factory.json` (`readDefs`; `.orchestrator/factory.json` when that is absent). The factory session writes the file when it starts, from the definitions the Orchestrator holds for its location; the probe never calls the Orchestrator. A factory whose session has never started has no file, and the probe returns no lines or stations (`source: 'none'`). A change in the Orchestrator shows here only after the session restarts.

The split exists so the probe can be shipped to a remote host verbatim (see [How a Probe Call Reaches a Remote Host](/docs/architecture/remote-probe-transport.md)). Locally the client calls the same `runQuery()` in-process, so local and remote share one code path.

## Rules for `src/probe.js`

- **Imports only `node:` built-ins.** Nothing from this package, nothing from `node_modules`. The file runs alone on the host; an import fails at load, before `main()` can write an envelope, and surfaces as `Unexpected output from <host> (exit 1)`.
- **Returns plain JSON.** No `Map`s, no class instances, no formatted strings. `buildLineState()` in `src/utils/line-state.js` turns bin listings back into `Map`s client-side.
- **Its pure functions are exported.** The line model (`topoSortStations`, `computeTerminal`, `groupLines`, `summarizeCounts`) is imported by the CLI, not copied. Apps that bundle the probe vendor `@assemblyline/al-control/probe` and byte-check it against the version they pin.
- **Writes nothing to stdout** except the envelope from `main()`. stdout is the data channel.
- **Stays Node 18-compatible.** A host's `/usr/bin/node` can be old (a stock Ubuntu one is v18).
- **Contains every path.** Workpiece dirs go through `stationsPath()` (must stay under `.factory/stations/`); file reads must stay inside the workpiece dir. Paths come from the client, and a probe bug is a prod bug.
- **Re-checks before it writes.** `remove` doesn't trust the client's selection — see [Clearing Workpieces Safely](/docs/architecture/clearing-workpieces-safely.md).
- **Resolves `~` itself.** Config paths are host paths; only the host knows its home dir. The resolved `root` comes back in every factory query.

## Round trips

Each `probe()` call is one `ssh` exec on a remote host (~0.2s with [connection sharing](/docs/architecture/ssh-connection-sharing.md)). Batch instead of looping:

- `logs` takes a list of workpiece dirs — `workpieces list` reads every log in one call.
- `factories` returns configured roots *and* the process list — `procs start/stop` need one call to decide.
- `workpieces watch` costs two calls per tick: `state`, then `logs` for the tracked set.
- `counts` covers several factories in one call and returns only numbers — for pollers (control-room's rail refreshes it every ~2s), not used by the CLI.
- `lines` returns each line's order, terminal, counts and summary, no ids: `lines status` uses it (4 KB where `state` is 403 KB on a factory with ~9,000 workpieces).
  With `counts: false` it reads only the definitions and returns each line's order and terminal: for a client that reads the bins with `state` already, such as control-room joining the two.
- `workpieces errors` reads every failed workpiece's `error.json` in one `errors` call per factory — summaries only (no stack, message capped), since a single error can carry a whole HTML page.

## Adding a query

Add a `case` to `runQuery()`, extend the `ProbeQuery` typedef, call it via `probe(host, query)`. `tests/probe.test.js` runs queries both in-process and through `node -` on stdin — cover the new one in both. A test also fails if the probe imports anything but `node:` built-ins.

## Related Notes

- [How a Probe Call Reaches a Remote Host](/docs/architecture/remote-probe-transport.md)
- [Code Copied From al-factory](/docs/architecture/code-copied-from-al-factory.md)
- [Clearing Workpieces Safely](/docs/architecture/clearing-workpieces-safely.md)
