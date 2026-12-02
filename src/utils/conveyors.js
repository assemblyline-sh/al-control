// @ts-check

/**
 * Conveyors move workpieces from one station's bin into another's `input/`. A station names
 * the bins it takes from in `conveyor.from` (one bin or a list), and the factory session moves
 * the work. Every reader goes through here.
 */

/**
 * @typedef {object} ConveyorMove
 * @property {string} source_bin - `STATION/BIN`, possibly with a sub-bin (`VM3/output/approved`)
 * @property {string} target_bin - Always the station's own `input`
 */

/**
 * Every move a station's conveyor makes: its `conveyor.from` bins into its `input/`.
 *
 * @param {{ short_code?: string, conveyor?: { from?: string | string[] } | null }} station - A station definition
 * @returns {ConveyorMove[]}
 */
export function conveyorMoves(station) {
  const from = station.conveyor?.from;
  const bins = from ? (Array.isArray(from) ? from : [from]) : [];
  return bins.map((source_bin) => ({ source_bin, target_bin: `${station.short_code ?? '?'}/input` }));
}

/**
 * `STATION/BIN` → the bin a conveyor moves it to, for every bin some conveyor drains. A sub-bin
 * source counts as its station bin. Clearing must skip these bins: another line still reads them.
 *
 * @param {{ short_code?: string, conveyor?: { from?: string | string[] } | null }[]} stations - Station definitions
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
