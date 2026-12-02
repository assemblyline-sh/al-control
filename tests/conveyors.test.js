import { describe, it, expect } from '@jest/globals';
import { conveyorMoves, drainedBins } from '../src/utils/conveyors.js';

const conveyor = (config) => ({ steps: [{ slug: 'lib-factory:move_files', config }] });

describe('conveyorMoves', () => {
  it('reads a single move and a moves array', () => {
    expect(conveyorMoves(conveyor({ source_bin: 'A1/output', target_bin: 'B1/input' }))).toEqual([
      { source_bin: 'A1/output', target_bin: 'B1/input' },
    ]);
    const moves = [
      { source_bin: 'A1/output/approved', target_bin: 'B1/input' },
      { source_bin: 'A2/output', target_bin: 'C1/input' },
    ];
    expect(conveyorMoves(conveyor({ moves }))).toEqual(moves);
  });

  it('reads conveyor.from: one bin or a list, into the station\'s input', () => {
    expect(conveyorMoves({ short_code: 'B1', conveyor: { from: 'A1/output' } })).toEqual([
      { source_bin: 'A1/output', target_bin: 'B1/input' },
    ]);
    expect(conveyorMoves({ short_code: 'JB1', conveyor: { from: ['JB0a/output', 'JB0b/output/late'] } })).toEqual([
      { source_bin: 'JB0a/output', target_bin: 'JB1/input' },
      { source_bin: 'JB0b/output/late', target_bin: 'JB1/input' },
    ]);
    expect(conveyorMoves({ short_code: 'B1', conveyor: null, steps: [] })).toEqual([]);
  });

  it('ignores other steps and the old lib-worker slug', () => {
    const station = {
      steps: [
        { slug: 'B1_01_check', config: { source_bin: 'A1/output' } },
        { slug: 'lib-worker:move_files', config: { source_bin: 'A1/output' } },
      ],
    };
    expect(conveyorMoves(station)).toEqual([]);
  });
});

describe('drainedBins', () => {
  it('counts a bin drained by conveyor.from, so clear skips it', () => {
    const drained = drainedBins([
      { short_code: 'EM2', conveyor: { from: 'EM1/output/transaction' } },
      { short_code: 'JB1', conveyor: { from: ['JB0a/output', 'JB0b/output'] } },
    ]);
    expect([...drained]).toEqual([
      ['EM1/output', 'EM2/input'],
      ['JB0a/output', 'JB1/input'],
      ['JB0b/output', 'JB1/input'],
    ]);
  });

  it('maps every drained STATION/BIN, sub-bins counting as their bin', () => {
    const drained = drainedBins([
      conveyor({ source_bin: 'A1/output', target_bin: 'B1/input' }),
      conveyor({ moves: [{ source_bin: 'B1/output/approved', target_bin: 'C1/input' }, { source_bin: 'B1/done', target_bin: 'D1/input' }] }),
      { steps: [{ slug: 'C1_01_finish', config: {} }] },
    ]);
    expect([...drained]).toEqual([
      ['A1/output', 'B1/input'],
      ['B1/output', 'C1/input'],
      ['B1/done', 'D1/input'],
    ]);
  });
});
