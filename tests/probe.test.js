import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, utimesSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { runQuery, groupLines } from '../src/probe.js';
import { buildLineState, resolvePosition, summarizeLine, workpieceRelDir } from '../src/utils/line-state.js';

/**
 * A factory repo with line VM: VM1 → VM2 (terminal), as its session's generated
 * `.factory/factory.json` defines it.
 *   VM1/output/wp-1         flat workpiece
 *   VM2/output/inv/wp-2     workpiece under a sub-bin (inv carries bin.json)
 *   VM2/failed/             exists but empty
 */
const GENERATED = {
  location: 'w',
  fetched_at: '2026-12-04T10:00:00Z',
  orchestrator_url: 'https://o.example',
  org: { id: 'org1', name: 'acme' },
  lines: [{ id: 'l1', code: 'VM', name: 'Vendor', location: 'w' }],
  stations: [
    { id: 'id1', short_code: 'VM1', line: 'VM' },
    { id: 'id2', short_code: 'VM2', line: 'VM', conveyor: { from: 'VM1/output' } },
  ],
};

function makeFactory() {
  const root = mkdtempSync(path.join(tmpdir(), 'al-control-factory-'));
  mkdirSync(path.join(root, '.factory'), { recursive: true });
  writeFileSync(path.join(root, '.factory', 'factory.json'), JSON.stringify(GENERATED));

  const wp = (rel, log) => {
    const dir = path.join(root, '.factory', 'stations', rel);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'pointer.json'), '{}');
    if (log) writeFileSync(path.join(dir, 'log.jsonl'), log);
  };
  wp('VM1/output/wp-1', '{"ts":"2026-01-01T00:00:00Z","station":"VM1","event":"station_complete"}\n\nnot json\n');
  wp('VM2/output/inv/wp-2');
  writeFileSync(path.join(root, '.factory', 'stations', 'VM2', 'output', 'inv', 'bin.json'), '{"sub_bin":"inv"}');
  mkdirSync(path.join(root, '.factory', 'stations', 'VM2', 'failed'), { recursive: true });
  return root;
}

describe('runQuery', () => {
  test('defs: stations, lines and the factory from the generated factory.json', () => {
    const root = makeFactory();
    const out = runQuery({ type: 'defs', path: root });
    expect(out.root).toBe(root);
    expect(out.source).toBe('session');
    expect(out.stations.map((s) => s.data.short_code)).toEqual(['VM1', 'VM2']);
    expect(out.lines.VM.name).toBe('Vendor');
    expect(out.factory).toEqual({ orchestrator_url: 'https://o.example', org: 'org1', location: 'w', fetched_at: '2026-12-04T10:00:00Z' });
  });

  test('lines: stations in conveyor order, the last one terminal', () => {
    const root = makeFactory();
    writeFileSync(path.join(root, '.factory', 'factory.json'), JSON.stringify({
      ...GENERATED,
      lines: [{ id: 'l1', code: 'EM', name: 'Email', location: 'w' }],
      stations: [
        { id: 's2', short_code: 'EM2', line: 'EM', conveyor: { from: 'EM10/output' } },
        { id: 's10', short_code: 'EM10', line: 'EM', conveyor: null },
      ],
    }));
    const { lines } = runQuery({ type: 'lines', path: root });
    expect(lines.EM.stations).toEqual(['EM10', 'EM2']);
    expect(lines.EM.terminal).toBe('EM2');
  });

  test('defs: source is none when there is no definition at all', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'al-control-empty-'));
    mkdirSync(path.join(root, 'src'), { recursive: true });
    writeFileSync(path.join(root, 'package.json'), JSON.stringify({ main: 'src/index.js', dependencies: { '@assemblyline/lib-factory': '1' } }));
    expect(runQuery({ type: 'defs', path: root }).source).toBe('none');
  });

  test('defs: an old factory.json, without stations, is no definition', () => {
    const root = makeFactory();
    writeFileSync(path.join(root, '.factory', 'factory.json'), JSON.stringify({ orchestrator_url: 'https://o.example', org: 'acme' }));
    const defs = runQuery({ type: 'defs', path: root });
    expect(defs.source).toBe('none');
    expect(defs.stations).toEqual([]);
    expect(defs.factory).toBeNull();
  });

  test('state carries the factory from the generated file', () => {
    expect(runQuery({ type: 'state', path: makeFactory() }).factory).toMatchObject({ org: 'org1', location: 'w' });
  });

  test('state: bins with sub-bins; missing bin dirs are null', () => {
    const out = runQuery({ type: 'state', path: makeFactory() });
    expect(out.bins.VM1.output).toEqual({ 'wp-1': 'wp-1' });
    expect(out.bins.VM2.output).toEqual({ 'wp-2': 'inv/wp-2' });
    expect(out.bins.VM2.failed).toEqual({});
    expect(out.bins.VM1.input).toBeNull();
  });

  test('state: a factory not yet restarted on .factory/ is read from temp/ and .orchestrator/', () => {
    const root = makeFactory();
    mkdirSync(path.join(root, 'temp'));
    renameSync(path.join(root, '.factory', 'stations'), path.join(root, 'temp', 'stations'));
    renameSync(path.join(root, '.factory'), path.join(root, '.orchestrator'));
    const out = runQuery({ type: 'state', path: root });
    expect(out.source).toBe('session');
    expect(out.stations_root).toBe(path.join(root, 'temp', 'stations'));
    expect(out.bins.VM1.output).toEqual({ 'wp-1': 'wp-1' });
  });

  test('state: stations_root is .factory/stations', () => {
    const root = makeFactory();
    expect(runQuery({ type: 'state', path: root }).stations_root).toBe(path.join(root, '.factory', 'stations'));
  });

  test('state result is plain JSON', () => {
    const out = runQuery({ type: 'state', path: makeFactory() });
    expect(JSON.parse(JSON.stringify(out))).toEqual(out);
  });

  test('logs: parsed, blank and malformed lines dropped, missing log is []', () => {
    const root = makeFactory();
    const { logs } = runQuery({ type: 'logs', path: root, dirs: ['VM1/output/wp-1', 'VM2/output/inv/wp-2'] });
    expect(logs['VM1/output/wp-1']).toEqual([{ ts: '2026-01-01T00:00:00Z', station: 'VM1', event: 'station_complete' }]);
    expect(logs['VM2/output/inv/wp-2']).toEqual([]);
  });

  test('logs: refuses paths outside the station folders', () => {
    expect(() => runQuery({ type: 'logs', path: makeFactory(), dirs: ['../../.orchestrator'] })).toThrow(/Refusing to touch outside/);
  });

  test('missing factory dir', () => {
    expect(() => runQuery({ type: 'state', path: '/definitely/not/here' })).toThrow(expect.objectContaining({ code: 'FACTORY_NOT_FOUND' }));
  });

  test('counts: per-bin numbers and station → line, per factory; a missing factory reports an error', () => {
    const root = makeFactory();
    const out = runQuery({ type: 'counts', paths: { a: root, gone: '/definitely/not/here' } });
    expect(out.a.lines).toEqual({ VM1: 'VM', VM2: 'VM' });
    expect(out.a.counts.VM1).toEqual({ input: null, doing: null, output: 1, failed: null, done: null });
    expect(out.a.counts.VM2).toMatchObject({ output: 1, failed: 0 });
    expect(out.gone.error).toMatch(/does not exist/);
  });

  test('factories: existence and package main', () => {
    const root = makeFactory();
    writeFileSync(path.join(root, 'package.json'), JSON.stringify({ main: 'src/index.js', dependencies: { '@assemblyline/lib-factory': '1' } }));
    const out = runQuery({ type: 'factories', paths: { a: root, gone: '/definitely/not/here' } });
    expect(out.factories).toEqual([
      { name: 'a', root, stations_root: path.join(root, '.factory', 'stations'), exists: true, main: 'src/index.js' },
      { name: 'gone', root: '/definitely/not/here', stations_root: '/definitely/not/here/temp/stations', exists: false, main: null },
    ]);
    expect(Array.isArray(out.procs)).toBe(true);
    expect(typeof out.pm2_found).toBe('boolean');
  });
});

describe('triage queries', () => {
  /** VM2/failed/wp-3 with an error and a binary file; VM1/done/wp-1 and a stray non-workpiece dir. */
  function makeTriageFactory() {
    const root = makeFactory();
    const st = path.join(root, '.factory', 'stations');
    mkdirSync(path.join(st, 'VM2', 'failed', 'wp-3', 'sub'), { recursive: true });
    writeFileSync(path.join(st, 'VM2', 'failed', 'wp-3', 'pointer.json'), '{}');
    writeFileSync(path.join(st, 'VM2', 'failed', 'wp-3', 'error.json'), JSON.stringify({ failed_at: 't', name: 'Error', message: 'x'.repeat(5000), stack: 's', code: 'E1' }));
    writeFileSync(path.join(st, 'VM2', 'failed', 'wp-3', 'sub', 'doc.pdf'), Buffer.from([0x25, 0x50, 0x00, 0xff]));
    mkdirSync(path.join(st, 'VM1', 'done', 'wp-1'), { recursive: true });
    writeFileSync(path.join(st, 'VM1', 'done', 'wp-1', 'pointer.json'), '{}');
    mkdirSync(path.join(st, 'VM1', 'done', 'not-a-workpiece'), { recursive: true });
    return root;
  }

  test('state: failed folders without pointer.json are orphans; sub-bins and other bins are not', () => {
    const root = makeTriageFactory();
    const st = path.join(root, '.factory', 'stations');
    mkdirSync(path.join(st, 'VM2', 'failed', 'orphan-1'), { recursive: true });
    writeFileSync(path.join(st, 'VM2', 'failed', 'orphan-1', 'error.json'), JSON.stringify({ message: 'ENOENT' }));
    mkdirSync(path.join(st, 'VM2', 'failed', 'inv', 'wp-4'), { recursive: true });
    writeFileSync(path.join(st, 'VM2', 'failed', 'inv', 'wp-4', 'pointer.json'), '{}');
    const out = runQuery({ type: 'state', path: root });
    expect(out.orphans).toEqual({ VM2: { 'orphan-1': 'orphan-1' } });
    expect(out.bins.VM2.failed).toEqual({ 'wp-3': 'wp-3', 'wp-4': 'inv/wp-4' });
    expect(runQuery({ type: 'counts', paths: { a: root } }).a.orphans).toEqual({ VM2: 1 });
    expect(runQuery({ type: 'errors', path: root, dirs: ['VM2/failed/orphan-1'] }).errors['VM2/failed/orphan-1'].message).toBe('ENOENT');
  });

  test('ages: later of folder and log.jsonl mtime; null when gone', () => {
    const root = makeTriageFactory();
    const dir = path.join(root, '.factory', 'stations', 'VM1', 'output', 'wp-1');
    utimesSync(dir, new Date('2026-01-01T00:00:00Z'), new Date('2026-01-01T00:00:00Z'));
    utimesSync(path.join(dir, 'log.jsonl'), new Date('2026-02-01T00:00:00Z'), new Date('2026-02-01T00:00:00Z'));
    const { ages } = runQuery({ type: 'ages', path: root, dirs: ['VM1/output/wp-1', 'VM1/done/gone'] });
    expect(ages['VM1/output/wp-1']).toBe(Date.parse('2026-02-01T00:00:00Z'));
    expect(ages['VM1/done/gone']).toBeNull();
  });

  test('errors: summary without stack, message capped, null when missing', () => {
    const { errors } = runQuery({ type: 'errors', path: makeTriageFactory(), dirs: ['VM2/failed/wp-3', 'VM1/output/wp-1'] });
    expect(errors['VM2/failed/wp-3']).toEqual({ failed_at: 't', name: 'Error', code: 'E1', message: 'x'.repeat(2000) });
    expect(errors['VM1/output/wp-1']).toBeNull();
  });

  test('workpiece: recursive file list and full error', () => {
    const out = runQuery({ type: 'workpiece', path: makeTriageFactory(), dir: 'VM2/failed/wp-3' });
    expect(out.files.map((f) => f.name)).toEqual(['error.json', 'pointer.json', 'sub/doc.pdf']);
    expect(out.error.stack).toBe('s');
  });

  test('read: text as utf8, binary as base64, no escaping the folder', () => {
    const root = makeTriageFactory();
    expect(runQuery({ type: 'read', path: root, dir: 'VM2/failed/wp-3', file: 'pointer.json' })).toEqual({ encoding: 'utf8', content: '{}' });
    const bin = runQuery({ type: 'read', path: root, dir: 'VM2/failed/wp-3', file: 'sub/doc.pdf' });
    expect(bin.encoding).toBe('base64');
    expect(Buffer.from(bin.content, 'base64')).toEqual(Buffer.from([0x25, 0x50, 0x00, 0xff]));
    expect(() => runQuery({ type: 'read', path: root, dir: 'VM2/failed/wp-3', file: '../../../VM1/output/wp-1/log.jsonl' })).toThrow(/outside the workpiece folder/);
    expect(() => runQuery({ type: 'read', path: root, dir: 'VM2/failed/wp-3', file: 'nope' })).toThrow(expect.objectContaining({ code: 'NOT_FOUND' }));
  });

  test('remove: deletes done/output workpieces', () => {
    const root = makeTriageFactory();
    expect(runQuery({ type: 'remove', path: root, dirs: ['VM1/done/wp-1', 'VM2/output/inv/wp-2'], keep: [] }).removed).toHaveLength(2);
    expect(existsSync(path.join(root, '.factory', 'stations', 'VM1', 'done', 'wp-1'))).toBe(false);
    expect(existsSync(path.join(root, '.factory', 'stations', 'VM2', 'output', 'inv'))).toBe(true);
  });

  test.each([
    ['a failed bin', ['VM2/failed/wp-3'], [], /Only done and output/],
    ['a kept bin', ['VM1/done/wp-1'], ['VM1/done'], /keep list/],
    ['a dir without pointer.json', ['VM1/done/not-a-workpiece'], [], /no pointer.json/],
    ['a path outside the station folders', ['VM1/done/../../../../x'], [], /Only done and output|outside the station folders/],
  ])('remove refuses %s, and deletes nothing in that batch', (_, dirs, keep, msg) => {
    const root = makeTriageFactory();
    expect(() => runQuery({ type: 'remove', path: root, dirs: ['VM1/output/wp-1', ...dirs], keep })).toThrow(msg);
    expect(existsSync(path.join(root, '.factory', 'stations', 'VM1', 'output', 'wp-1'))).toBe(true);
  });

  test('requeue: failed and done workpieces go back to their own input, flat, minus the stale error', () => {
    const root = makeTriageFactory();
    const st = path.join(root, '.factory', 'stations');
    writeFileSync(path.join(st, 'VM2', 'failed', 'wp-3', 'error.txt'), 'boom');
    writeFileSync(path.join(st, 'VM2', 'failed', 'wp-3', 'log.jsonl'), '{"ts":"t","station":"VM2","event":"station_failed"}\n');
    mkdirSync(path.join(st, 'VM2', 'failed', 'inv', 'wp-4'), { recursive: true });
    writeFileSync(path.join(st, 'VM2', 'failed', 'inv', 'wp-4', 'pointer.json'), '{}');

    const out = runQuery({ type: 'requeue', path: root, dirs: ['VM2/failed/wp-3', 'VM2/failed/inv/wp-4', 'VM1/done/wp-1'] });
    expect(out.requeued).toHaveLength(3);

    const wp3 = path.join(st, 'VM2', 'input', 'wp-3');
    expect(existsSync(path.join(st, 'VM2', 'failed', 'wp-3'))).toBe(false);
    expect(existsSync(path.join(wp3, 'pointer.json'))).toBe(true);
    expect(existsSync(path.join(wp3, 'sub', 'doc.pdf'))).toBe(true);
    expect(existsSync(path.join(wp3, 'error.json'))).toBe(false);
    expect(existsSync(path.join(wp3, 'error.txt'))).toBe(false);
    const events = readFileSync(path.join(wp3, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(events.map((e) => e.event)).toEqual(['station_failed', 'requeued']);
    expect(events[1]).toMatchObject({ station: 'VM2', from: 'failed' });

    expect(existsSync(path.join(st, 'VM2', 'input', 'wp-4', 'pointer.json'))).toBe(true);
    expect(existsSync(path.join(st, 'VM1', 'input', 'wp-1', 'pointer.json'))).toBe(true);
  });

  test.each([
    ['an output workpiece', ['VM1/output/wp-1'], /Only failed and done/],
    ['an output workpiece dressed up as failed', ['VM2/failed/../output/inv/wp-2'], /Only failed and done/],
    ['a dir without pointer.json', ['VM1/done/not-a-workpiece'], /no pointer.json/],
    ['a path outside the station folders', ['VM2/failed/../../../../x'], /outside the station folders/],
  ])('requeue refuses %s, and moves nothing in that batch', (_, dirs, msg) => {
    const root = makeTriageFactory();
    expect(() => runQuery({ type: 'requeue', path: root, dirs: ['VM2/failed/wp-3', ...dirs] })).toThrow(msg);
    expect(existsSync(path.join(root, '.factory', 'stations', 'VM2', 'failed', 'wp-3', 'error.json'))).toBe(true);
    expect(existsSync(path.join(root, '.factory', 'stations', 'VM2', 'input'))).toBe(false);
  });

  test('requeue refuses when input already holds that id', () => {
    const root = makeTriageFactory();
    mkdirSync(path.join(root, '.factory', 'stations', 'VM2', 'input', 'wp-3'), { recursive: true });
    expect(() => runQuery({ type: 'requeue', path: root, dirs: ['VM2/failed/wp-3'] })).toThrow(/already exists/);
    expect(existsSync(path.join(root, '.factory', 'stations', 'VM2', 'failed', 'wp-3'))).toBe(true);
  });
});

describe('remote entry (node - over stdin)', () => {
  const source = readFileSync(new URL('../src/probe.js', import.meta.url), 'utf8');
  const run = (query) => JSON.parse(execFileSync(
    process.execPath,
    ['--input-type=module', '-'],
    { input: `${source}\nmain(${JSON.stringify(query)});\n`, encoding: 'utf8' },
  ));

  test('returns an ok envelope with the same data as in-process', () => {
    const root = makeFactory();
    expect(run({ type: 'state', path: root })).toEqual({ ok: true, data: runQuery({ type: 'state', path: root }) });
  });

  test('a query far past the 128 KB argv limit', () => {
    const root = makeFactory();
    const dirs = Array.from({ length: 20000 }, (_, i) => `VM1/output/wp-${i}`);
    expect(Object.keys(run({ type: 'logs', path: root, dirs }).data.logs)).toHaveLength(20000);
  });

  test('a refused remove comes back as a REFUSED envelope', () => {
    const root = makeFactory();
    expect(run({ type: 'remove', path: root, dirs: ['VM1/input/x'], keep: [] })).toMatchObject({ ok: false, error: { code: 'REFUSED' } });
  });

  test('errors come back as a structured envelope', () => {
    expect(run({ type: 'state', path: '/definitely/not/here' })).toEqual({
      ok: false,
      error: { code: 'FACTORY_NOT_FOUND', message: 'Factory directory does not exist: /definitely/not/here' },
    });
  });
});

describe('line model over probe output', () => {
  test('orders stations, finds terminal, resolves positions', () => {
    const lines = buildLineState(runQuery({ type: 'state', path: makeFactory() }));
    expect(lines.VM.stations).toEqual(['VM1', 'VM2']);
    expect(lines.VM.terminal).toBe('VM2');

    const pos = resolvePosition('wp-2', lines);
    expect(pos).toMatchObject({ station: 'VM2', bin: 'output', subpath: 'inv/wp-2', terminal: true });
    expect(workpieceRelDir(pos, 'wp-2')).toBe('VM2/output/inv/wp-2');

    expect(summarizeLine(lines.VM)).toMatchObject({ in_flight: 1, stuck: 0, finished: 1 });
  });
});

describe('lines query (the probe computes the line model)', () => {
  test('stations in order, terminal, counts, summary; no workpiece ids', () => {
    const out = runQuery({ type: 'lines', path: makeFactory() });
    expect(out.lines.VM).toEqual({
      code: 'VM',
      name: 'Vendor',
      location: 'w',
      stations: ['VM1', 'VM2'],
      terminal: 'VM2',
      counts: {
        VM1: { input: null, doing: null, output: 1, failed: null, done: null },
        VM2: { input: null, doing: null, output: 1, failed: 0, done: null },
      },
      orphans: {},
      summary: { in_flight: 1, stuck: 0, finished: 1, stuck_locations: [], biggest_flow: { count: 1, at: 'VM1/output' } },
    });
    expect(JSON.stringify(out)).not.toContain('wp-1');
  });

  test('counts: false gives each line its shape from the definitions, no bin counts', () => {
    const root = makeFactory();
    const full = runQuery({ type: 'lines', path: root });
    const shape = runQuery({ type: 'lines', path: root, counts: false });
    const { counts, orphans, summary, ...rest } = full.lines.VM;
    expect(shape.lines.VM).toEqual(rest);
    expect(shape.factory).toEqual(full.factory);
  });

  test('its summary matches the CLI summary over the full state', () => {
    const root = makeFactory();
    const lines = buildLineState(runQuery({ type: 'state', path: root }));
    expect(runQuery({ type: 'lines', path: root }).lines.VM.summary).toEqual(summarizeLine(lines.VM));
  });

  test('the same over node - on stdin', () => {
    const root = makeFactory();
    const source = readFileSync(new URL('../src/probe.js', import.meta.url), 'utf8');
    const out = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-'], {
      input: `${source}\nmain(${JSON.stringify({ type: 'lines', path: root })});\n`,
      encoding: 'utf8',
    }));
    expect(out).toEqual({ ok: true, data: runQuery({ type: 'lines', path: root }) });
  });
});

describe('state: scanning one line', () => {
  /** Two lines, so a filter has something to leave out: CA (CA1) and SM (SM1). */
  function makeTwoLineFactory() {
    const root = mkdtempSync(path.join(tmpdir(), 'al-control-two-line-'));
    mkdirSync(path.join(root, '.factory'), { recursive: true });
    writeFileSync(path.join(root, '.factory', 'factory.json'), JSON.stringify({
      location: 'w',
      lines: [{ id: 'l1', code: 'CA' }, { id: 'l2', code: 'SM' }],
      stations: [
        { id: 'c1', short_code: 'CA1', line: 'CA' },
        { id: 's1', short_code: 'SM1', line: 'SM' },
      ],
    }));
    const wp = (rel) => {
      const dir = path.join(root, '.factory', 'stations', rel);
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, 'pointer.json'), '{}');
    };
    wp('CA1/input/ca-1');
    wp('SM1/input/sm-1');
    return root;
  }

  test('reads the named line and leaves the other line out of bins', () => {
    const out = runQuery({ type: 'state', path: makeTwoLineFactory(), line: 'CA' });
    expect(Object.keys(out.bins)).toEqual(['CA1']);
    expect(out.bins.CA1.input).toEqual({ 'ca-1': 'ca-1' });
    expect(out.scanned_line).toBe('CA');
  });

  test('still returns every station def, so the client can name the lines that exist', () => {
    const out = runQuery({ type: 'state', path: makeTwoLineFactory(), line: 'CA' });
    expect(out.stations.map((s) => s.data.short_code).sort()).toEqual(['CA1', 'SM1']);
    expect(Object.keys(groupLines(out.stations)).sort()).toEqual(['CA', 'SM']);
  });

  test('an unknown line reads no bins but still reports the stations', () => {
    const out = runQuery({ type: 'state', path: makeTwoLineFactory(), line: 'ZZ' });
    expect(out.bins).toEqual({});
    expect(Object.keys(groupLines(out.stations)).sort()).toEqual(['CA', 'SM']);
  });

  test('without a line it reads every station, as before', () => {
    const out = runQuery({ type: 'state', path: makeTwoLineFactory() });
    expect(Object.keys(out.bins).sort()).toEqual(['CA1', 'SM1']);
    expect(out.scanned_line).toBeNull();
  });

  test('the filtered result matches the full one for that line', () => {
    const root = makeTwoLineFactory();
    const full = runQuery({ type: 'state', path: root });
    const one = runQuery({ type: 'state', path: root, line: 'CA' });
    expect(one.bins.CA1).toEqual(full.bins.CA1);
    expect(buildLineState(one).CA).toEqual(buildLineState(full).CA);
  });
});

describe('a bin level holds workpieces or sub-bins, never both', () => {
  /** A one-station factory whose VM1/output is built by `fill`. */
  function makeBin(fill) {
    const root = mkdtempSync(path.join(tmpdir(), 'al-control-level-'));
    mkdirSync(path.join(root, '.factory'), { recursive: true });
    writeFileSync(path.join(root, '.factory', 'factory.json'), JSON.stringify({
      location: 'w',
      lines: [{ id: 'l1', code: 'VM' }],
      stations: [{ id: 'id1', short_code: 'VM1', line: 'VM' }],
    }));
    const out = path.join(root, '.factory', 'stations', 'VM1', 'output');
    mkdirSync(out, { recursive: true });
    fill({
      workpiece: (rel) => {
        mkdirSync(path.join(out, rel), { recursive: true });
        writeFileSync(path.join(out, rel, 'pointer.json'), '{}');
      },
      subBin: (name, marked = true) => {
        mkdirSync(path.join(out, name), { recursive: true });
        if (marked) writeFileSync(path.join(out, name, 'bin.json'), `{"sub_bin":"${name}"}`);
      },
      stray: (name) => {
        mkdirSync(path.join(out, name), { recursive: true });
        writeFileSync(path.join(out, name, 'notes.txt'), 'x');
      },
    });
    return root;
  }

  const output = (root) => runQuery({ type: 'state', path: root }).bins.VM1.output;

  test('a level of workpieces is read from a sample', () => {
    const root = makeBin(({ workpiece }) => { for (const id of ['a', 'b', 'c', 'd']) workpiece(id); });
    expect(output(root)).toEqual({ a: 'a', b: 'b', c: 'c', d: 'd' });
  });

  test('a marked sub-bin level is walked into', () => {
    const root = makeBin(({ subBin, workpiece }) => {
      subBin('invoices');
      subBin('receipts');
      workpiece('invoices/wp-1');
      workpiece('receipts/wp-2');
    });
    expect(output(root)).toEqual({ 'wp-1': 'invoices/wp-1', 'wp-2': 'receipts/wp-2' });
  });

  test('an empty marked sub-bin is placed, where nothing else could', () => {
    const root = makeBin(({ subBin }) => { subBin('parked'); subBin('split'); });
    expect(output(root)).toEqual({});
  });

  test('an unmarked sub-bin still gives the right answer, through the fallback', () => {
    const root = makeBin(({ subBin, workpiece }) => {
      subBin('invoices', false);
      workpiece('invoices/wp-1');
    });
    expect(output(root)).toEqual({ 'wp-1': 'invoices/wp-1' });
  });

  test('strays before the workpieces do not speak for the level', () => {
    const root = makeBin(({ stray, workpiece }) => {
      stray('aaa-left-behind');
      workpiece('zzz-wp');
    });
    expect(output(root)['zzz-wp']).toBe('zzz-wp');
  });

  test('the failed bin is still read in full, so orphans are found', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'al-control-failed-'));
    mkdirSync(path.join(root, '.factory'), { recursive: true });
    writeFileSync(path.join(root, '.factory', 'factory.json'), JSON.stringify({
      location: 'w',
      lines: [{ id: 'l1', code: 'VM' }],
      stations: [{ id: 'id1', short_code: 'VM1', line: 'VM' }],
    }));
    const failed = path.join(root, '.factory', 'stations', 'VM1', 'failed');
    mkdirSync(path.join(failed, 'wp-1'), { recursive: true });
    writeFileSync(path.join(failed, 'wp-1', 'pointer.json'), '{}');
    mkdirSync(path.join(failed, 'left-behind'), { recursive: true });
    writeFileSync(path.join(failed, 'left-behind', 'notes.txt'), 'x');
    mkdirSync(path.join(failed, 'quarantine'), { recursive: true });
    writeFileSync(path.join(failed, 'quarantine', 'bin.json'), '{"sub_bin":"quarantine"}');

    const out = runQuery({ type: 'state', path: root });
    expect(out.bins.VM1.failed).toEqual({ 'wp-1': 'wp-1' });
    // A marked sub-bin in failed/ is a sub-bin, not an orphan.
    expect(out.orphans.VM1).toEqual({ 'left-behind': 'left-behind' });
  });

  test('clearing refuses a folder that is not a workpiece, whatever the scan said', () => {
    const root = makeBin(({ subBin }) => { subBin('parked'); });
    expect(() => runQuery({ type: 'remove', path: root, dirs: ['VM1/output/parked'], keep: [] }))
      .toThrow(expect.objectContaining({ code: 'REFUSED' }));
  });
});

describe('probe.js stays one self-contained file', () => {
  test('imports only node: built-ins', () => {
    const source = readFileSync(new URL('../src/probe.js', import.meta.url), 'utf8');
    const specifiers = [...source.matchAll(/^\s*import\s[^'"]*['"]([^'"]+)['"]/gm)].map((m) => m[1]);
    expect(specifiers.length).toBeGreaterThan(0);
    expect(specifiers.filter((s) => !s.startsWith('node:'))).toEqual([]);
  });

  test('the package exports it, so other apps can vendor and byte-check it', async () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    expect(pkg.exports['./probe']).toBe('./src/probe.js');
  });
});
