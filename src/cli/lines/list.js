import { topoSortStations, codeOf } from '../../utils/line-state.js';
import { loadDefs } from '../../utils/factory-data.js';
import { formatTable } from '../../utils/format.js';

/**
 * `al-control lines list -f <factory>` — the lines the factory session read from the
 * orchestrator at its last start: name, location, station count and members in conveyor order.
 * Definitional; `lines status` has live counts.
 *
 * @param {{json?: boolean}} argv
 * @param {import('../../config.js').FactoryContext} factory
 */
export async function listLinesHandler(argv, factory) {
  const { json } = argv;
  const { stations, lines: line_defs } = loadDefs(factory);

  if (stations.length === 0) {
    if (json) {
      console.log(JSON.stringify({}, null, 2));
      return;
    }
    console.log(`No stations for ${factory.name}: .orchestrator/factory.json is written when the factory session starts.`);
    console.log('Start the factory session, or see the definitions with "al-orc lines list".');
    return;
  }

  // Stations without a line field group under '(unassigned)'.
  const groups = new Map();
  for (const s of stations) {
    const key = s.line ?? '(unassigned)';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  // A line file with no stations yet still exists as a definition.
  for (const code of Object.keys(line_defs)) {
    if (!groups.has(code)) groups.set(code, []);
  }

  if (json) {
    const out = {};
    for (const [line, members] of groups) {
      const def = line_defs[line] || null;
      out[line] = {
        name: def?.name ?? null,
        location: def?.location ?? null,
        stations: topoSortStations(members).map((m) => ({ short_code: m.data.short_code, id: m.data.id, name: m.data.name })),
      };
    }
    console.log(JSON.stringify(out, null, 2));
    return;
  }

  const rows = [...groups.keys()].sort().map((line) => {
    const members = groups.get(line);
    const def = line_defs[line];
    return [
      line,
      def?.name && def.name !== line ? def.name : '—',
      def?.location ?? '—',
      String(members.length),
      topoSortStations(members).map(codeOf).join(', ') || '—',
    ];
  });

  console.log(formatTable(['LINE', 'NAME', 'LOCATION', 'STATIONS', 'MEMBERS'], rows));
  console.log('');
  console.log(`Total: ${groups.size} lines, ${stations.length} stations`);
  console.log(`Run \`al-control lines status ${factory.flags}\` for live bin counts.`);
}
