import { describe, expect, it } from 'vitest';
import { concordance, concordanceCsv, crossTableCsv, typedIsolates } from './concordance';
import { seededRandom } from './random';

/** Clusters {0,1,2}, {3,4}, {5} against types {0,1}, {2,3,4}, {5}. */
const A = ['1', '1', '1', '2', '2', '3'];
const B = ['x', 'x', 'y', 'y', 'y', 'z'];

describe('concordance', () => {
  it('follows the arithmetic of a small example', () => {
    const c = concordance(A, B)!;
    // Pairs: 15 in all; same cluster 3 + 1 = 4; same type 1 + 3 = 4; both {0,1} and {3,4} = 2.
    expect(c.isolates).toBe(6);
    expect(c.a).toEqual({ types: 3, d: expect.closeTo(11 / 15) });
    expect(c.b).toEqual({ types: 3, d: expect.closeTo(11 / 15) });
    // Rand: expected 4·4/15; (2 − 16/15) / (4 − 16/15) = 14/44.
    expect(c.ari).toBeCloseTo(14 / 44);
    // Wallace 2/4; by chance 4/15; (1/2 − 4/15) / (1 − 4/15) = (7/30) / (11/15) = 7/22.
    expect(c.aToB.w).toBeCloseTo(0.5);
    expect(c.aToB.expected).toBeCloseTo(4 / 15);
    expect(c.aToB.adjusted).toBeCloseTo(7 / 22);
    expect(c.table).toEqual({
      rows: ['1', '2', '3'],
      columns: ['x', 'y', 'z'],
      counts: [
        [2, 1, 0],
        [0, 2, 0],
        [0, 0, 1],
      ],
    });
  });

  it('tells the two directions apart', () => {
    // Clusters {0,1}, {2,3} inside the types {0,1,2,3}, {4,5}, with 4 and 5 unclustered.
    const c = concordance(['1', '1', '2', '2', '3', '4'], ['x', 'x', 'x', 'x', 'y', 'y'])!;
    // Same cluster 2 pairs, all of the same type: 2/2. Same type 6 + 1 = 7 pairs, 2 of them of the same cluster: 2/7.
    expect(c.aToB.w).toBe(1);
    expect(c.aToB.adjusted).toBeCloseTo(1);
    expect(c.bToA.w).toBeCloseTo(2 / 7);
    // By chance 2/15: (2/7 − 2/15) / (13/15) = (16/105) / (13/15) = 16/91.
    expect(c.bToA.adjusted).toBeCloseTo(16 / 91);
    // The adjusted value is 1 whichever isolate is removed: no interval, instead of one of no width.
    expect(c.aToB.ci).toBeNull();
  });

  it('gives the jackknife interval of the pseudo-values', () => {
    // Clusters {0,1,2,3}, {4,5,6,7}; types {0,1,2}, {3,4,5,6,7}. Of 28 pairs: cluster 12, type 3 + 10 = 13, both 3 + 6 = 9.
    const c = concordance([...'11112222'], [...'xxxyyyyy'])!;
    // T = (9/12 − 13/28) / (15/28) = 8/15.
    expect(c.aToB.adjusted).toBeCloseTo(8 / 15);
    // Without an isolate (21 pairs, 9 of the same cluster in every case):
    //   0, 1 or 2 — type 13 − 2 = 11, both 9 − 2 = 7: (7/9 − 11/21) / (10/21) = 8/15.
    //   3         — type 13 − 4 = 9, both 9: 1.
    //   4 to 7    — type 13 − 4 = 9, both 9 − 3 = 6: (6/9 − 9/21) / (12/21) = 5/12.
    const without = [8 / 15, 8 / 15, 8 / 15, 1, 5 / 12, 5 / 12, 5 / 12, 5 / 12];
    const pseudo = without.map((t) => 8 * (8 / 15) - 7 * t);
    const mean = pseudo.reduce((s, p) => s + p, 0) / 8;
    const se = Math.sqrt(pseudo.reduce((s, p) => s + (p - mean) ** 2, 0) / 7 / 8);
    // 8/15 ± 1.96·0.49 passes both limits: at most 1, at least the value of W = 0, −(13/28) / (15/28) = −13/15.
    expect(c.aToB.ci![0]).toBeCloseTo(Math.max(-13 / 15, 8 / 15 - 1.96 * se));
    expect(c.aToB.ci![1]).toBe(1);

    // The same table ten times over is narrower and needs no clipping: compared with removing every isolate in turn.
    const a = [...'11112222'.repeat(10)];
    const b = [...'xxxyyyyy'.repeat(10)];
    const big = concordance(a, b)!.aToB;
    const n = a.length;
    const p = a.map((_, i) => n * big.adjusted! - (n - 1) * concordance(a.filter((_, j) => j !== i), b.filter((_, j) => j !== i))!.aToB.adjusted!);
    const m = p.reduce((s, x) => s + x, 0) / n;
    const margin = 1.96 * Math.sqrt(p.reduce((s, x) => s + (x - m) ** 2, 0) / (n - 1) / n);
    expect(big.ci![0]).toBeCloseTo(big.adjusted! - margin);
    expect(big.ci![1]).toBeCloseTo(big.adjusted! + margin);
  });

  it('is 1 for the same partition with other names', () => {
    const c = concordance(A, A.map((t) => `ST${t}`))!;
    expect(c.ari).toBeCloseTo(1);
    for (const w of [c.aToB, c.bToA]) {
      expect(w.w).toBe(1);
      expect(w.adjusted).toBeCloseTo(1);
    }
  });

  it('swaps the directions with the partitions', () => {
    const random = seededRandom(3);
    const pick = (k: number) => Array.from({ length: 40 }, () => String(Math.floor(random() * k)));
    const [a, b] = [pick(3), pick(6)];
    const c = concordance(a, b)!;
    const s = concordance(b, a)!;
    expect(s.aToB).toEqual(c.bToA);
    expect(s.bToA).toEqual(c.aToB);
    expect([s.a, s.b]).toEqual([c.b, c.a]);
    expect(s.ari).toBeCloseTo(c.ari!);
  });

  it('is about 0 for independent partitions', () => {
    const random = seededRandom(11);
    const pick = (k: number) => Array.from({ length: 2000 }, () => String(Math.floor(random() * k)));
    const c = concordance(pick(4), pick(7))!;
    expect(c.aToB.w).toBeCloseTo(1 / 7, 1);
    for (const v of [c.ari!, c.aToB.adjusted!, c.bToA.adjusted!]) expect(Math.abs(v)).toBeLessThan(0.01);
  });

  it('gives no value to what is not defined', () => {
    expect(concordance(['1', '1'], ['x', 'x'])).toBeNull();
    // Nothing grouped by either method, and everything in one group by both.
    const apart = concordance(['1', '2', '3'], ['x', 'y', 'z'])!;
    expect(apart.ari).toBeNull();
    expect(apart.aToB).toMatchObject({ w: null, adjusted: null, ci: null });
    const together = concordance(['1', '1', '1'], ['x', 'x', 'x'])!;
    expect(together.ari).toBeNull();
    expect(together.aToB).toMatchObject({ w: 1, expected: 1, adjusted: null, ci: null });
    // Only one direction has pairs.
    const one = concordance(['1', '2', '3'], ['x', 'x', 'y'])!;
    expect(one.aToB.w).toBeNull();
    expect(one.bToA).toMatchObject({ w: 0, expected: 0, adjusted: 0 });
    // Without isolate 0 or 1 no pair is left.
    expect(one.bToA.ci).toBeNull();
  });
});

describe('isolates compared', () => {
  it('counts each isolate once and leaves out the doubtful ones', () => {
    const isolates = [[0, 1], [2], [3, 4], [5, 6], [7]];
    // Lane 1 has no value and takes that of lane 0; ST5 and st5 are the same.
    const t = typedIsolates(isolates, [1, 1, 2, 3, 4, 5, 5, 6], ['ST5', '', ' st5 ', 'ST1', 'ST1', 'ST1', 'ST2', ' ']);
    expect(t).toEqual({ clusters: ['1', '2'], values: ['ST5', 'ST5'], missing: [[7]], split: [[3, 4]], conflicting: [[5, 6]] });
  });
});

describe('CSV', () => {
  it('writes the measures and the cross table', () => {
    const t = typedIsolates(A.map((_, i) => [i]), A.map(Number), B);
    const c = concordance(t.clusters, t.values)!;
    const lines = concordanceCsv(c, t, '80%', 'MLST').split('\n');
    expect(lines).toContain('"Cut-off","80%",,');
    expect(lines).toContain('"Isolates compared",6,,');
    expect(lines).toContain('"Wallace, gel clusters to MLST",0.5000,,');
    expect(lines.find((l) => l.startsWith('"Adjusted Wallace, MLST'))).toMatch(/^"Adjusted Wallace, MLST to gel clusters",0\.3182,-?\d\.\d{4},\d\.\d{4}$/);
    expect(lines.every((l) => l.replace(/"[^"]*"/g, '').split(',').length === 4)).toBe(true);
    expect(crossTableCsv(c.table, 'MLST')).toBe('"Gel cluster / MLST","x","y","z"\n"1",2,1,0\n"2",0,2,0\n"3",0,0,1');
  });
});

describe('missing results', () => {
  it('never takes "ND", "NA" or a dash for a type', () => {
    const t = typedIsolates([[0], [1], [2], [3], [4]], [1, 1, 2, 2, 3], ['ND', 'n/a', '-', '', 'ST10']);
    expect(t.missing).toHaveLength(4);
    expect(t.values).toEqual(['ST10']);
  });
});
