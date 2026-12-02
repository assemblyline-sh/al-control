// @ts-check

/**
 * Conveyors move workpieces from one station's bin into another's `input/`. A station names
 * them in `conveyor.from` (one bin or a list), which the factory session runs; a station not
 * yet migrated still has a `lib-factory:move_files` step, with one move (`source_bin`,
 * `target_bin`) or a `moves` array. Every reader goes through here, so both count.
 */

export const CONVEYOR_SLUG = 'lib-factory:move_files';

/**
 * @typedef {object} ConveyorMove
 * @property {string} source_bin - `STATION/BIN`, possibly with a sub-bin (`VM3/output/approved`)
 * @property {string} target_bin
 * @property {string} [mode]
 */

/**
 * Every move a station's conveyor makes: its `conveyor.from` bins into its `input/`, and any
 * `move_files` steps.
 *
 * @param {{ short_code?: string, conveyor?: { from?: string | string[] } | null, steps?: any[] }} station - A station definition
 * @returns {ConveyorMove[]}
 */
export function conveyorMoves(station) {
  const moves = [];
  const from = station.conveyor?.from;
  for (const source_bin of from ? (Array.isArray(from) ? from : [from]) : []) {
    moves.push({ source_bin, target_bin: `${station.short_code ?? '?'}/input` });
  }
  for (const step of station.steps || []) {
    if (step.slug !== CONVEYOR_SLUG || !step.config) continue;
    for (const move of step.config.moves ?? [step.config]) {
      if (move?.source_bin) moves.push(move);
    }
  }
  return moves;
}

/**
 * `STATION/BIN` → the bin a conveyor moves it to, for every bin some conveyor drains. A sub-bin
 * source counts as its station bin. Clearing must skip these bins: another line still reads them.
 *
 * @param {{ steps?: any[] }[]} stations - Station definitions
 * @returns {Map<string, string>}
 */
export function drainedBins(stations) {
  const drained = new Map();
  for (const station of stations) {
    for (const move of conveyorMoves(station)) {
      drained.set(move.source_bin.split('/').slice(0, 2).join('/'), move.target_bin || '?');
    }
  }
  return drained;
}
