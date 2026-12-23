import { describe, expect, it } from 'vitest';
import { movedDoubts, pruneDoubts, toggleDoubts } from './bandedit';
import { bandMatrixCsv, bandMatrixNexus, matchBands, UNKNOWN_BAND } from './bandmatch';
import { binaryDistance } from './bootstrap';
import { identify } from './identify';
import { evaluatePoint, prepareScan } from './optimise';
import { seededRandom } from './random';
import { commonBands, distanceMatrix, firmBands, laneDistance, pairBands, type ComparableLane } from './similarity';
import { classDistances, laneClasses } from './tolerance';
import type { Lane } from './types';

const lane = (mw: number[], uncertain?: number[]): ComparableLane => ({ mw, profile: [], ...(uncertain ? { uncertain } : {}) });
const without = (l: ComparableLane) => lane(l.mw.filter((_, i) => !l.uncertain?.includes(i)));

describe('doubtful bands in comparisons', () => {
  it('are neither a match nor a difference', () => {
    // 500 is doubtful in the first lane: absent or present in the other, the rest is equal.
    const a = lane([1000, 800, 500, 200], [2]);
    expect(laneDistance('Dice', a, lane([1000, 800, 200]), 5)).toBe(0);
    expect(laneDistance('Dice', a, lane([1000, 800, 500, 200]), 5)).toBe(0);
    // A band that matches nothing still counts: 3 common of 3 and 4.
    expect(laneDistance('Dice', a, lane([1000, 800, 300, 200]), 5)).toBeCloseTo(1 - 6 / 7);
    // One doubtful band can only excuse one band.
    expect(laneDistance('Dice', a, lane([1000, 800, 502, 498, 200]), 5)).toBeCloseTo(1 - 6 / 7);
  });

  it('are not evidence of similarity on their own', () => {
    expect(laneDistance('Dice', lane([500], [0]), lane([500]), 5)).toBe(1);
    expect(laneDistance('Dice', lane([500, 100], [0]), lane([500]), 5)).toBe(1);
    expect(classDistances('Dice', [[UNKNOWN_BAND, 0], [1, 0]])[0][1]).toBe(1);
  });

  it('never lower the similarity, and are symmetric, for every coefficient and with optimisation', () => {
    const r = seededRandom(5);
    for (let k = 0; k < 150; k++) {
      const random = () => {
        const mw = Array.from({ length: 3 + Math.floor(r() * 8) }, () => 100 * r());
        return lane(mw, mw.flatMap((_, i) => (r() < 0.25 ? [i] : [])));
      };
      const [a, b] = [random(), random()];
      for (const opt of [0, 3])
        for (const m of ['Dice', 'Jaccard', 'Ochiai', "Jeffrey's X", 'Band difference'] as const) {
          const d = laneDistance(m, a, b, 2, opt);
          expect(d).toBeCloseTo(laneDistance(m, b, a, 2, opt), 9);
          expect(d).toBeLessThanOrEqual(laneDistance(m, without(a), without(b), 2, opt) + 1e-9);
        }
      // Without doubts, the pairing counts as the usual scan.
      expect(pairBands(a.mw, b.mw, 2).pairs).toHaveLength(commonBands(a.mw, b.mw, 2));
    }
  });

  it('are left out of the band classes and written as ?', () => {
    const lanes = [lane([1000, 500]), lane([1000, 503], [1]), lane([1000, 700], [1]), lane([1000])];
    const m = laneClasses(lanes, 5);
    expect(m.classes).toEqual([1000, 500]);
    expect(m.matrix).toEqual([[1, 1], [1, UNKNOWN_BAND], [1, 0], [1, 0]]);
    expect(classDistances('Dice', m.matrix)[1]).toEqual([0, 0, 0, 0]);
    expect(bandMatrixCsv(m, ['a', 'b', 'c', 'd']).split('\n')[2]).toBe('"b",1,?');
    expect(bandMatrixNexus(m, ['a', 'b', 'c', 'd'])).toMatch(/'b' 1\?/);
    // Resampled only on what is unknown: no evidence.
    expect(binaryDistance('Dice', [1, UNKNOWN_BAND], [1, 1], [0, 2])).toBe(1);
    expect(matchBands([[10], [10]], 1).matrix).toEqual([[1], [1]]);
  });

  it('are treated alike by the tolerance analysis and by identification', () => {
    const lanes = [lane([1000, 800, 500], [2]), lane([1000, 800]), lane([1000, 300, 100])];
    const options = { method: 'Dice' as const, linkage: 'UPGMA' as const, tolerances: [1], optimisations: [0], cutoff: 99 };
    expect(evaluatePoint(prepareScan(lanes, options), 1, 0).clusters).toBe(2);
    expect(distanceMatrix('Dice', lanes, 9)[0][1]).toBe(0);
    const hit = identify(lanes[0], [{ item: 'x', type: 'A', lane: lane([1000, 800, 503]) }], { similarity: 'Dice', tolerance: 1, cutoff: null }).hits[0];
    expect(hit.similarity).toBe(100);
    expect(hit.bands).toEqual({ pairs: [[0, 0], [1, 1]], queryOnly: [], refOnly: [] });
    expect(firmBands(lanes[0])).toBe(2);
  });
});

describe('marking doubtful bands', () => {
  const gelLane = { bands: [10, 20, 30], isReference: false } as Lane;

  it('marks, unmarks and follows the band that moves', () => {
    const marked = toggleDoubts(gelLane, [1, 2]);
    expect(marked.uncertain).toEqual([20, 30]);
    expect(toggleDoubts(marked, [0, 1]).uncertain).toEqual([10, 20, 30]);
    expect(toggleDoubts(marked, [1, 2])).toEqual(gelLane);
    expect(movedDoubts(marked, 20, 25)).toEqual({ uncertain: [25, 30] });
    expect(movedDoubts(marked, 10, 12)).toEqual({ uncertain: [20, 30] });
    expect(movedDoubts(gelLane, 10, 12)).toEqual({});
  });

  it('forgets the doubts of bands that are gone, and those of markers', () => {
    const marked = toggleDoubts(gelLane, [1, 2]);
    expect(pruneDoubts({ ...marked, bands: [10, 30] }).uncertain).toEqual([30]);
    expect(pruneDoubts({ ...marked, bands: [10] })).toEqual({ ...gelLane, bands: [10] });
    expect(pruneDoubts({ ...marked, isReference: true })).toEqual({ ...gelLane, isReference: true });
  });
});
