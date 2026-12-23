import { describe, expect, it } from 'vitest';
import { cluster } from './cluster';
import { cutTree } from './treecut';
import { groupIsolates, joinHeight, limitPercent, simpson, summaryCutoffs, typing } from './typing';

/** Four lanes: 0 and 1 at 5 %, 2 at 20 % of both, 3 at 60 % of all. */
const D = [
  [0, 0.05, 0.2, 0.6],
  [0.05, 0, 0.2, 0.6],
  [0.2, 0.2, 0, 0.6],
  [0.6, 0.6, 0.6, 0],
];
const tree = cluster(D, 'UPGMA');

describe("Simpson's index", () => {
  it('follows Hunter and Gaston, with the interval of Grundmann et al.', () => {
    // 1 − 2·1/(4·3); variance = 4/4·(0.15625 − 0.375²) = 0.125².
    const s = simpson([2, 1, 1])!;
    expect(s.d).toBeCloseTo(5 / 6);
    expect(s.ci![0]).toBeCloseTo(5 / 6 - 0.25);
    expect(s.ci![1]).toBe(1);
  });

  it('is 1 when all differ and 0 when all are equal, without an interval', () => {
    expect(simpson([1, 1, 1])).toEqual({ d: 1, ci: null });
    expect(simpson([5])).toEqual({ d: 0, ci: null });
    expect(simpson([1])).toBeNull();
    expect(simpson([])).toBeNull();
  });
});

describe('isolates and replicates', () => {
  it('groups lanes by value and leaves those without one apart', () => {
    expect(groupIsolates([0, 1, 2, 3, 4], ['A1', ' a1', '', '', 'B'])).toEqual([[0, 1], [2], [3], [4]]);
    expect(groupIsolates([0, 2], null)).toEqual([[0], [2]]);
  });

  it('finds the cut-off that keeps lanes together', () => {
    expect(joinHeight(tree, [0, 1])).toBeCloseTo(0.05);
    expect(joinHeight(tree, [0, 2])).toBeCloseTo(0.2);
    expect(joinHeight(tree, [1, 2, 3])).toBeCloseTo(0.6);
    expect(joinHeight(tree, [2])).toBe(0);
  });

  it('agrees with the cut of the tree for every linkage, inversions included', () => {
    // An almost equilateral triangle: with centroids, the second merge is lower than the first.
    const T = [
      [0, 0.5, 0.51, 0.9],
      [0.5, 0, 0.51, 0.9],
      [0.51, 0.51, 0, 0.9],
      [0.9, 0.9, 0.9, 0],
    ];
    for (const link of ['UPGMA', 'UPGMC', 'Single linkage', 'Complete linkage', 'Ward'] as const) {
      const t = cluster(T, link);
      for (const pair of [[0, 1], [0, 2], [1, 3]]) {
        const h = joinHeight(t, pair);
        const together = (x: number) => new Set(pair.map((i) => cutTree(t, x).groups[i])).size === 1;
        expect(together(h), link).toBe(true);
        expect(together(h - 1e-6), link).toBe(false);
      }
    }
  });

  it('counts each isolate once and reports those that are split', () => {
    const t = typing(D, tree, [0, 1, 2, 3], ['x', 'x', 'y', 'x']);
    expect(t.isolates).toEqual([[0, 1, 3], [2]]);
    expect(t.replicates[0].max).toBeCloseTo(0.6);
    expect(t.replicates[0].mean).toBeCloseTo(1.25 / 3);
    expect(t.limit).toBeCloseTo(0.6);
    // At 90 %: {0,1}, {2}, {3}. Isolate x counts with lanes 0 and 1.
    expect(t.at(0.1)).toMatchObject({ types: 2, largest: 1, split: [0], d: 1 });
    expect(t.at(0.6)).toMatchObject({ types: 1, largest: 2, split: [], d: 0 });
  });

  it('leaves out marker lanes and works without replicates', () => {
    const t = typing(D, tree, [0, 1, 2], null);
    expect(t.limit).toBeNull();
    expect(t.at(0.1)).toMatchObject({ types: 2, largest: 2, d: 1 - 2 / 6 });
  });

  it('gives a cut-off that really keeps the replicates together', () => {
    for (const h of [0.05, 0.123456, 1 / 3, 0.2]) {
      expect(1 - limitPercent(h) / 100).toBeGreaterThanOrEqual(h - 1e-9);
      expect(1 - (limitPercent(h) + 0.1) / 100).toBeLessThan(h + 1e-9);
    }
    expect(summaryCutoffs(87)).toContain(87);
    expect(summaryCutoffs(80)).toHaveLength(9);
  });
});
