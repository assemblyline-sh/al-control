/**
 * Factory data — what command handlers read, wherever the factory lives.
 * Each call is one probe round trip (in-process locally, one ssh exec remotely).
 */

import path from 'node:path';

import { probe } from '../transport.js';
import { buildLineState } from './line-state.js';
import { groupLines } from '../probe.js';

/**
 * Station + line definitions: what the factory session read from the orchestrator at its last
 * start (`.factory/factory.json`).
 * @param {import('../config.js').FactoryContext} factory
 * @returns {{root: string, stations: import('./line-state.js').StationDef[], lines: Object<string, object>}}
 */
export function loadDefs(factory) {
  return probe(factory.host, { type: 'defs', path: factory.path });
}

/**
 * Every line's station order, terminal, live bin counts and summary — the
 * probe's `lines` query. Counts only, so it is cheap to poll over SSH.
 * @param {import('../config.js').FactoryContext} factory
 * @returns {{root: string, factory: object|null, lines: Object<string, {code: string, name: string|null, location: string|null, stations: string[], terminal: string, counts: Object<string, Object<string, number|null>>, orphans: Object<string, number>, summary: import('../probe.js').LineSummary}>}}
 */
export function loadLineSummaries(factory) {
  return probe(factory.host, { type: 'lines', path: factory.path });
}

/**
 * Live per-line state, plus the station defs it was built from and the
 * orphaned failed folders (no pointer.json) per station.
 *
 * With `line`, the probe reads that line's station bins and no others, and
 * `lines` holds that one line. The rest are left out on purpose: their bins
 * were never read, so they would come back empty and read as "nothing there".
 * `all_line_codes` always names every line in the factory, so a caller can
 * still report what it could have asked for.
 *
 * @param {import('../config.js').FactoryContext} factory
 * @param {string} [line] - read only this line
 * @returns {{root: string, stations_root: string, lines: Object<string, import('./line-state.js').LineState>, all_line_codes: string[], stations: import('./line-state.js').StationDef[], orphans: Object<string, Object<string, string>>}}
 */
export function loadLines(factory, line) {
  const query = { type: 'state', path: factory.path };
  if (line) query.line = line;
  const state = probe(factory.host, query);
  const scanned = buildLineState(state);
  const all_line_codes = Object.keys(groupLines(state.stations)).sort();
  const lines = line ? (scanned[line] ? { [line]: scanned[line] } : {}) : scanned;
  return { root: state.root, stations_root: state.stations_root, lines, all_line_codes, stations: state.stations, orphans: state.orphans ?? {} };
}

/**
 * Parsed log.jsonl per workpiece dir (relative to the station folders).
 * @param {import('../config.js').FactoryContext} factory
 * @param {string[]} rel_dirs
 * @returns {Object<string, Array<{ts: string, station: string, event: string}>>}
 */
export function loadLogs(factory, rel_dirs) {
  if (rel_dirs.length === 0) return {};
  return probe(factory.host, { type: 'logs', path: factory.path, dirs: rel_dirs }).logs;
}

/**
 * Live per-line state for each factory. Host-wide (several factories), a factory
 * whose directory is missing is reported on stderr and skipped; asked for by
 * name, it's an error.
 * @param {import('../config.js').FactoryContext[]} factories
 * @returns {Array<{factory: import('../config.js').FactoryContext, root: string, lines: Object<string, import('./line-state.js').LineState>, orphans: Object<string, Object<string, string>>}>}
 */
export function loadLinesEach(factories) {
  const out = [];
  for (const factory of factories) {
    try {
      out.push({ factory, ...loadLines(factory) });
    } catch (err) {
      if (factories.length === 1 || err.code !== 'FACTORY_NOT_FOUND') throw err;
      console.error(`Skipping ${factory.name}: ${err.message}`);
    }
  }
  return out;
}

/**
 * error.json summaries (`failed_at`, `name`, `code`, `message`) per workpiece
 * dir; `null` where there's none.
 * @param {import('../config.js').FactoryContext} factory
 * @param {string[]} rel_dirs
 */
export function loadErrors(factory, rel_dirs) {
  if (rel_dirs.length === 0) return {};
  return probe(factory.host, { type: 'errors', path: factory.path, dirs: rel_dirs }).errors;
}

/**
 * Last activity (ms since epoch) per workpiece dir; `null` if it's gone.
 * @param {import('../config.js').FactoryContext} factory
 * @param {string[]} rel_dirs
 * @returns {Object<string, number|null>}
 */
export function loadAges(factory, rel_dirs) {
  if (rel_dirs.length === 0) return {};
  return probe(factory.host, { type: 'ages', path: factory.path, dirs: rel_dirs }).ages;
}

/**
 * A workpiece folder's files (recursive, with sizes) and its full error.json.
 * @param {import('../config.js').FactoryContext} factory
 * @param {string} rel_dir
 * @returns {{files: Array<{name: string, size: number}>, error: object|null}}
 */
export function loadWorkpieceFiles(factory, rel_dir) {
  return probe(factory.host, { type: 'workpiece', path: factory.path, dir: rel_dir });
}

/**
 * Absolute path of a workpiece folder on its host.
 * @param {string} stations_root - absolute station folders on the host (from the probe)
 * @param {string} rel_dir - workpiece dir relative to the station folders
 */
export function workpiecePath(stations_root, rel_dir) {
  return path.posix.join(stations_root, rel_dir);
}

/**
 * Where a workpiece folder lives: a Cmd-clickable file:// URL locally,
 * `host:/abs/path` (scp-style) on a remote host.
 * @param {import('../config.js').FactoryContext} factory
 * @param {string} stations_root - absolute station folders on the host (from the probe)
 * @param {string} rel_dir - workpiece dir relative to the station folders
 */
export function workpieceLocation(factory, stations_root, rel_dir) {
  const abs = workpiecePath(stations_root, rel_dir);
  return factory.host.is_local ? `file://${encodeURI(abs)}` : `${factory.host.ssh}:${abs}`;
}
