import { describe, it, expect } from '@jest/globals';
import { conveyorMoves, drainedBins } from '../src/utils/conveyors.js';

describe('conveyorMoves', () => {
  it("reads conveyor.from: one bin or a list, into the station's input", () => {
    expect(conveyorMoves({ short_code: 'B1', conveyor: { from: 'A1/output' } })).toEqual([
      { source_bin: 'A1/output', target_bin: 'B1/input' },
    ]);
    expect(conveyorMoves({ short_code: 'JB1', conveyor: { from: ['JB0a/output', 'JB0b/output/late'] } })).toEqual([
      { source_bin: 'JB0a/output', target_bin: 'JB1/input' },
      { source_bin: 'JB0b/output/late', target_bin: 'JB1/input' },
    ]);
  });

  it('is empty for a station without a conveyor, whatever its steps', () => {
    expect(conveyorMoves({ short_code: 'B1', conveyor: null })).toEqual([]);
    const stale = { short_code: 'B1', steps: [{ slug: 'lib-factory:move_files', config: { source_bin: 'A1/output' } }] };
    expect(conveyorMoves(stale)).toEqual([]);
  });
});

describe('drainedBins', () => {
  it('maps every drained STATION/BIN, sub-bins counting as their bin', () => {
    const drained = drainedBins([
      { short_code: 'EM2', conveyor: { from: 'EM1/output/transaction' } },
      { short_code: 'JB1', conveyor: { from: ['JB0a/output', 'JB0b/output'] } },
      { short_code: 'EM3' },
    ]);
    expect([...drained]).toEqual([
      ['EM1/output', 'EM2/input'],
      ['JB0a/output', 'JB1/input'],
      ['JB0b/output', 'JB1/input'],
    ]);
  });
});
