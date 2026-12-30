import { describe, expect, it } from 'vitest';
import { panelColumns, type PanelColumn } from './panel';
import { seededRandom } from './random';
import { associationCsv, benjaminiHochberg, fisherTest, isolatesCsv, mergeStates, resistance, summaryCsv, tallyText } from './resistance';
import { groupIsolates } from './typing';

type Table = [number, number][];

/** The definition, table by table: sum of the probabilities that are not above the observed one. */
function bruteForce(table: Table): number {
  const comb = (n: number, k: number) => {
    let c = 1;
    for (let i = 1; i <= k; i++) c = (c * (n - k + i)) / i;
    return Math.round(c);
  };
  const n = table.map(([a, b]) => a + b);
  const drawn = table.reduce((s, [a]) => s + a, 0);
  const observed = table.reduce((w, [a], i) => w * comb(n[i], a), 1);
  let extreme = 0;
  const rec = (i: number, left: number, ways: number) => {
    if (i === n.length) {
      if (left === 0 && ways <= observed) extreme += ways;
      return;
    }
    for (let k = 0; k <= Math.min(n[i], left); k++) rec(i + 1, left - k, ways * comb(n[i], k));
  };
  rec(0, drawn, 1);
  return extreme / comb(n.reduce((a, b) => a + b, 0), drawn);
}

describe("Fisher's exact test", () => {
  it('gives the values of fisher.test for 2 x 2 tables', () => {
    // The two examples in the help of fisher.test in R. By hand, the tea tasting is (16 + 16 + 1 + 1) / 70 = 17/35.
    expect(fisherTest([[3, 1], [1, 3]])?.p).toBeCloseTo(17 / 35, 10);
    // Convictions of twins; the value was computed with exact integers and with fisher_exact of SciPy 1.16.
    expect(fisherTest([[2, 15], [10, 3]])?.p).toBeCloseTo(0.0005367241191434358, 12);
  });

  it('gives the exact values of r x 2 tables', () => {
    // Computed apart in Python with exact fractions over all the tables.
    expect(fisherTest([[3, 0], [0, 3], [1, 2]])).toEqual({ p: expect.closeTo(1 / 7, 10), method: 'exact' });
    expect(fisherTest([[5, 0], [1, 4], [0, 3], [2, 2]])?.p).toBeCloseTo(9 / 442, 10);
    expect(fisherTest([[12, 3], [4, 11], [7, 7], [0, 6]])?.p).toBeCloseTo(0.0017289445906622032, 10);
  });

  it('agrees with counting every table', () => {
    const random = seededRandom(7);
    let compared = 0;
    for (let t = 0; t < 200; t++) {
      const table = Array.from({ length: 2 + Math.floor(random() * 4) }, (): [number, number] => [Math.floor(random() * 5), Math.floor(random() * 5)]);
      const p = fisherTest(table);
      if (!p) continue;
      expect(p.method).toBe('exact');
      expect(p.p).toBeCloseTo(bruteForce(table), 9);
      compared++;
    }
    expect(compared).toBeGreaterThan(150);
  });

  it('is not made when there is nothing to compare', () => {
    for (const table of [[], [[2, 3]], [[2, 0], [3, 0]], [[0, 2], [0, 3]], [[2, 3], [0, 0]]] as Table[]) expect(fisherTest(table)).toBeNull();
  });

  it('estimates by Monte Carlo beyond the limit, always with the same result', () => {
    const table: Table = [[8, 2], [1, 9], [4, 6]];
    const estimate = fisherTest(table, 10);
    expect(estimate?.method).toBe('monte-carlo');
    // Its standard error is 0.0006.
    expect(Math.abs((estimate?.p ?? 1) - 0.007807374508234604)).toBeLessThan(0.003);
    expect(fisherTest(table, 10)).toEqual(estimate);
    // Many large clusters of different sizes reach the limit by themselves.
    const large = Array.from({ length: 25 }, (_, i): [number, number] => [5 + i, 7 + ((i * 5) % 11)]);
    expect(fisherTest(large)?.method).toBe('monte-carlo');
  });
});

describe('Benjamini-Hochberg', () => {
  it('adjusts as by hand', () => {
    // Ranked: 0.01·4/1 = 0.04; 0.03·4/2 = 0.06 and 0.04·4/3 = 0.0533, so both 0.0533; 0.2·4/4 = 0.2.
    const adjusted = benjaminiHochberg([0.04, 0.01, 0.2, 0.03]);
    [0.16 / 3, 0.04, 0.2, 0.16 / 3].forEach((p, i) => expect(adjusted[i]).toBeCloseTo(p, 12));
    expect(benjaminiHochberg([])).toEqual([]);
    expect(benjaminiHochberg([0.9, 1])).toEqual([1, 1]);
  });
});

describe('resistance by cluster', () => {
  const column = (header: string, values: string[]): PanelColumn => panelColumns([{ header, values }])[0];
  const each = (n: number) => Array.from({ length: n }, (_, i) => [i]);

  it('leaves what was not tested out of the totals and I out of the resistant', () => {
    const r = resistance([column('Amp', ['R', 'R', 'I', 'S', '', 'nd', 'NS']), column('tem', ['1', '1', '0', '', '', '', ''])], each(7), [1, 1, 1, 2, 2, 2, 3]);
    expect(r.clusters).toEqual([{ cluster: 1, isolates: 3 }, { cluster: 2, isolates: 3 }]);
    expect(r.unclustered).toBe(1);
    expect(r.rows[0]).toMatchObject({ overall: { tested: 4, positive: 2, intermediate: 1 }, unread: 1 });
    expect(r.rows[0].clusters).toEqual([{ tested: 3, positive: 2, intermediate: 1 }, { tested: 1, positive: 0, intermediate: 0 }]);
    expect(tallyText(r.rows[0].clusters[0])).toBe('2/3 (67%)');
    expect(r.rows[1].clusters[1].tested).toBe(0);
    expect(tallyText(r.rows[1].clusters[1])).toBe('not tested');
    // No result in cluster 2, so there is nothing to compare.
    expect(r.rows[1].association).toBeNull();
  });

  it('gives the MAR index over the drugs tested, not the genes', () => {
    const drugs = [['R', 'R', ''], ['R', 'S', ''], ['R', 'I', 'nd'], ['R', '', '']].map((v, i) => column(`D${i}`, v));
    const r = resistance([...drugs, column('gene', ['1', '1', '1'])], each(3), null);
    expect(r.isolates.map((s) => [s.tested, s.resistant, s.mar])).toEqual([[4, 4, 1], [3, 1, 1 / 3], [0, 0, null]]);
    expect(r.threeOrMore).toEqual({ count: 1, of: 2 });
    expect(r.clusters).toBeNull();
    expect(r.rows.every((x) => x.association === null)).toBe(true);
  });

  it('tests only the clusters of two or more isolates and adjusts for the columns tested', () => {
    const groups = [1, 1, 1, 1, 2, 2, 2, 2, 3];
    const tea = column('Tea', ['R', 'R', 'R', 'I', 'R', 'S', 'S', 'S', 'R']);
    const all = column('All', ['R', 'R', 'R', 'R', 'S', 'S', 'S', 'S', 'R']);
    const r = resistance([tea, column('Same', Array<string>(9).fill('R')), all], each(9), groups);
    expect(r.rows[0].association).toEqual({ p: expect.closeTo(17 / 35, 10), adjusted: expect.closeTo(17 / 35, 10), method: 'exact', isolates: 8, clusters: 2 });
    expect(r.rows[1].association).toBeNull();
    // 2/70, times the two columns tested.
    expect(r.rows[2].association).toMatchObject({ p: expect.closeTo(1 / 35, 10), adjusted: expect.closeTo(2 / 35, 10) });
  });

  it('counts replicates once, and neither conflicts nor markers', () => {
    // Leaf 6 is a marker in cluster 2: that cluster has a single isolate.
    const isolates = groupIsolates([0, 1, 2, 3, 4, 5], ['A', 'a', 'B', 'B', 'C', 'D', 'A']);
    const r = resistance([column('Amp', ['R', '', 'R', 'S', 'S', 'R', 'R'])], isolates, [1, 1, 1, 1, 1, 2, 2]);
    expect(r.clusters).toEqual([{ cluster: 1, isolates: 3 }]);
    expect(r.isolates.map((s) => s.states[0])).toEqual(['R', null, 'S', 'R']);
    expect(r.isolates.map((s) => s.conflicts)).toEqual([[], [0], [], []]);
    expect(r.rows[0]).toMatchObject({ overall: { tested: 3, positive: 2 }, clusters: [{ tested: 2, positive: 1 }] });
    expect(mergeStates(['R', 'I'])).toEqual({ state: null, conflict: true });
    expect(mergeStates(['other', 'S'])).toEqual({ state: null, conflict: true });
    expect(mergeStates([null, null])).toEqual({ state: null, conflict: false });
  });

  it('leaves out of the clusters an isolate with lanes in several', () => {
    const isolates = [[0, 4], [1], [2], [3], [5]];
    const r = resistance([column('Amp', ['R', 'R', 'R', 'S', 'R', 'S'])], isolates, [1, 1, 1, 2, 2, 2]);
    expect(r.split).toEqual([0]);
    expect(r.isolates[0].cluster).toBeNull();
    expect(r.clusters).toEqual([{ cluster: 1, isolates: 2 }, { cluster: 2, isolates: 2 }]);
    expect(r.rows[0].overall).toMatchObject({ tested: 5, positive: 3 });
    expect(r.rows[0].association).toMatchObject({ isolates: 4, p: expect.closeTo(1 / 3, 10) });
    expect(isolatesCsv(r, (s) => `=${s.lanes[0]}x`, (i) => `L${i}`).split('\n')[1]).toBe(`"'=0x","L0; L4",several,1,1,1.000,""`);
  });

  it('writes the numbers tested in the CSV files', () => {
    const r = resistance([column('Amp', ['R', 'R', 'I', '']), column('tem', ['1', '1', '0', '0'])], each(4), [1, 1, 2, 2]);
    expect(summaryCsv(r).split('\n').slice(1)).toEqual([
      '"Amp",drug,"All",4,3,2,1,66.7',
      '"Amp",drug,"Cluster 1",2,2,2,0,100.0',
      '"Amp",drug,"Cluster 2",2,1,0,1,0.0',
      '"tem",gene,"All",4,4,2,,50.0',
      '"tem",gene,"Cluster 1",2,2,2,,100.0',
      '"tem",gene,"Cluster 2",2,2,0,,0.0',
    ]);
    expect(associationCsv(r).split('\n')[2]).toBe('"tem",gene,4,2,0.3333,0.3333,exact');
  });
});
