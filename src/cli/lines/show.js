import {
  topoSortStations,
  codeOf,
} from '../../utils/line-state.js';
import { loadDefs } from '../../utils/factory-data.js';
import { formatHeader, formatField, formatTable, formatSection } from '../../utils/format.js';
import { conveyorMoves } from '../../utils/conveyors.js';

/**
 * `al-control lines show <line> -f <factory>` — definitional view of a line:
 * stations in dependency order plus conveyor topology.
 *
 * @param {{line: string, json?: boolean}} argv
 * @param {import('../../config.js').FactoryContext} factory
 */
export async function showLineHandler(argv, factory) {
  const { line: line_arg, json } = argv;
  const { stations, lines: line_defs } = loadDefs(factory);
  const line_def = line_defs[line_arg] || null;

  const members = stations.filter((s) => s.line === line_arg);
  if (members.length === 0 && !line_def) {
    console.error(`Line not found: ${line_arg}`);
    console.error(`Run "al-control lines list ${factory.flags}" to see available lines.`);
    process.exit(1);
  }

  const ordered = topoSortStations(members);

  if (json) {
    console.log(JSON.stringify({ line: line_def, stations: ordered.map((m) => m.data) }, null, 2));
    return;
  }

  console.log(formatHeader('Line', line_arg));
  if (line_def?.name && line_def.name !== line_arg) console.log(formatField('Name', line_def.name, 12));
  console.log(formatField('Location', line_def?.location ?? '—', 12));
  if (line_def?.description) console.log(formatField('Description', line_def.description, 12));
  console.log(formatField('Stations', String(members.length), 12));
  console.log('');

  const rows = ordered.map((m) => [
    codeOf(m),
    m.data.name || '—',
    m.data.is_enabled === false ? 'no' : 'yes',
    (m.data.auto_drain_enabled ?? m.data.watch_enabled) ? 'on' : 'off',
  ]);
  console.log(formatTable(['STATION', 'NAME', 'ENABLED', 'AUTO-DRAIN'], rows));

  // Each station's conveyor.from: the bins it takes work from.
  const conveyors = [];
  for (const m of ordered) {
    for (const move of conveyorMoves(m.data)) {
      conveyors.push([codeOf(m), move.source_bin, move.target_bin]);
    }
  }
  if (conveyors.length > 0) {
    console.log(formatSection('Conveyors'));
    console.log(formatTable(['AT STATION', 'FROM BIN', 'TO BIN'], conveyors));
  }

  console.log('');
  console.log(`Run \`al-control lines status ${line_arg} ${factory.flags}\` for live bin counts.`);
}
