// Agreement between two typing methods on the same isolates, as in Comparing Partitions: here, the clusters of
// the gel at a cut-off and the types held in a lane field (MLST, serotype…).
import { csvCell } from './csv';
import { adjustedRandIndex } from './optimise';
import { panelState } from './panel';
import { simpson } from './typing';

export interface Wallace {
  /** Probability that two isolates of the same type by the first method are of the same type by the second. */
  w: number | null;
  /** The value expected if the methods were independent: 1 − Simpson's index of the second. */
  expected: number;
  /** The same probability once chance is discounted: 0 = as expected by chance, 1 = the first predicts the second. */
  adjusted: number | null;
  /** Approximate 95 % confidence interval of `adjusted`; null when it cannot be estimated. */
  ci: [number, number] | null;
}

export interface Partition {
  types: number;
  /** Simpson's index of diversity. */
  d: number;
}

export interface CrossTable {
  /** Types of each method, in natural order. */
  rows: string[];
  columns: string[];
  /** Isolates of every pair of types: counts[row][column]. */
  counts: number[][];
}

export interface Concordance {
  isolates: number;
  a: Partition;
  b: Partition;
  /** Adjusted Rand index; null when neither method separates, or neither groups, any isolates. */
  ari: number | null;
  aToB: Wallace;
  bToA: Wallace;
  table: CrossTable;
}

const pairs = (n: number) => (n * (n - 1)) / 2;
const sum = (list: number[]) => list.reduce((x, y) => x + y, 0);

/** `both`, `first` and `second` = pairs of isolates of the same type by both methods and by each; `all` = every pair. */
function adjustedWallace(both: number, first: number, second: number, all: number): number | null {
  // Without pairs of the same type there is no probability; with a single type in the second, chance already gives 1.
  if (first === 0 || second === all) return null;
  const expected = second / all;
  return (both / first - expected) / (1 - expected);
}

/** From the first method (rows of `counts`) to the second (columns). */
function wallace(counts: number[][]): Wallace {
  const rows = counts.map(sum);
  const columns = counts[0].map((_, j) => sum(counts.map((r) => r[j])));
  const n = sum(rows);
  const all = pairs(n);
  const both = sum(counts.flat().map(pairs));
  const first = sum(rows.map(pairs));
  const second = sum(columns.map(pairs));
  const adjusted = adjustedWallace(both, first, second, all);
  return {
    w: first === 0 ? null : both / first,
    expected: second / all,
    adjusted,
    ci: adjusted === null ? null : jackknife(),
  };

  /**
   * Interval from the jackknife pseudo-values n·T − (n − 1)·T₋ᵢ, the method that Severiano et al. (PLoS One, 2011)
   * recommend for these coefficients: 1.96 standard errors of their mean on each side. It is centred on the
   * coefficient, not on that mean, so that it always contains the number shown, and is clipped to the values the
   * coefficient can take: from the one of W = 0 to 1. Null if the coefficient does not exist without one of the
   * isolates or never changes: an interval of no width (as when W = 1) would look like certainty.
   */
  function jackknife(): [number, number] | null {
    const values: { value: number; times: number }[] = [];
    for (let i = 0; i < rows.length; i++)
      for (let j = 0; j < columns.length; j++) {
        const times = counts[i][j];
        if (!times) continue;
        // An isolate takes with it its pairs; all those of a cell give the same value.
        const without = adjustedWallace(both - (times - 1), first - (rows[i] - 1), second - (columns[j] - 1), pairs(n - 1));
        if (without === null) return null;
        values.push({ value: n * adjusted! - (n - 1) * without, times });
      }
    const mean = sum(values.map((v) => v.times * v.value)) / n;
    const variance = sum(values.map((v) => v.times * (v.value - mean) ** 2)) / (n - 1);
    if (variance < 1e-12) return null;
    const margin = 1.96 * Math.sqrt(variance / n);
    const expected = second / all;
    return [Math.max(-expected / (1 - expected), adjusted! - margin), Math.min(1, adjusted! + margin)];
  }
}

const natural = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare;

/** Agreement between two partitions given as the types of the same isolates; null with fewer than three. */
export function concordance(a: string[], b: string[]): Concordance | null {
  const n = a.length;
  if (n !== b.length) throw new Error('The two methods must have the same isolates.');
  if (n < 3) return null;
  const rows = [...new Set(a)].sort(natural);
  const columns = [...new Set(b)].sort(natural);
  const rowOf = new Map(rows.map((t, i) => [t, i]));
  const columnOf = new Map(columns.map((t, i) => [t, i]));
  const counts = rows.map(() => new Array<number>(columns.length).fill(0));
  a.forEach((t, i) => counts[rowOf.get(t)!][columnOf.get(b[i])!]++);
  const transposed = columns.map((_, j) => counts.map((r) => r[j]));
  // Two partitions without groups, or of one group, are equal but there is no agreement to measure.
  const trivial = rows.length === columns.length && (rows.length === 1 || rows.length === n);
  return {
    isolates: n,
    a: { types: rows.length, d: simpson(counts.map(sum))!.d },
    b: { types: columns.length, d: simpson(transposed.map(sum))!.d },
    ari: trivial ? null : adjustedRandIndex(a, b),
    aToB: wallace(counts),
    bToA: wallace(transposed),
    table: { rows, columns, counts },
  };
}

export interface TypedIsolates {
  /** Cluster and value of every isolate compared. */
  clusters: string[];
  values: string[];
  /** Isolates left out (groups of lanes): without a value, or whose lanes disagree in the cluster or in the value. */
  missing: number[][];
  split: number[][];
  conflicting: number[][];
}

/**
 * The two types of every isolate, which counts once. `isolates` = its lanes; `groups` = cluster of every lane, where
 * an unclustered lane has a number of its own; `values` = the other field in every lane. Values that differ only in
 * case or outer spaces are the same, and a lane without one takes that of the other lanes of its isolate.
 */
export function typedIsolates(isolates: number[][], groups: number[], values: string[]): TypedIsolates {
  const out: TypedIsolates = { clusters: [], values: [], missing: [], split: [], conflicting: [] };
  /** First spelling of every value. */
  const spelling = new Map<string, string>();
  for (const lanes of isolates) {
    const found = new Set<string>();
    for (const i of lanes) {
      const v = values[i].trim();
      // "ND", "NA" or a dash is a missing result, as in the panel: as a type, it would group unrelated isolates.
      if (panelState(v, 'sir') === null) continue;
      const k = v.toLowerCase();
      if (!spelling.has(k)) spelling.set(k, v);
      found.add(k);
    }
    if (found.size === 0) out.missing.push(lanes);
    else if (found.size > 1) out.conflicting.push(lanes);
    else if (new Set(lanes.map((i) => groups[i])).size > 1) out.split.push(lanes);
    else {
      out.clusters.push(String(groups[lanes[0]]));
      out.values.push(spelling.get([...found][0])!);
    }
  }
  return out;
}

/** One measure per row. `field` = name of the other method. */
export function concordanceCsv(c: Concordance, t: TypedIsolates, cutoff: string, field: string): string {
  const fmt = (v: number | null | undefined) => v?.toFixed(4) ?? '';
  const row = (name: string, value: string | number, ci?: [number, number] | null) => [csvCell(name), value, fmt(ci?.[0]), fmt(ci?.[1])].join(',');
  const direction = (from: string, to: string, w: Wallace) => [
    row(`Wallace, ${from} to ${to}`, fmt(w.w)),
    row(`Wallace expected by chance, ${from} to ${to}`, fmt(w.expected)),
    row(`Adjusted Wallace, ${from} to ${to}`, fmt(w.adjusted), w.ci),
  ];
  return [
    'measure,value,ci_low,ci_high',
    row('Cut-off', csvCell(cutoff)),
    row('Compared with', csvCell(field)),
    row('Isolates compared', c.isolates),
    row('Left out: no value', t.missing.length),
    row('Left out: lanes in different clusters', t.split.length),
    row('Left out: lanes with different values', t.conflicting.length),
    row('Types, gel clusters', c.a.types),
    row(`Types, ${field}`, c.b.types),
    row("Simpson's index, gel clusters", fmt(c.a.d)),
    row(`Simpson's index, ${field}`, fmt(c.b.d)),
    row('Adjusted Rand index', fmt(c.ari)),
    ...direction('gel clusters', field, c.aToB),
    ...direction(field, 'gel clusters', c.bToA),
  ].join('\n');
}

export function crossTableCsv(t: CrossTable, field: string): string {
  return [
    [csvCell(`Gel cluster / ${field}`), ...t.columns.map(csvCell)].join(','),
    ...t.rows.map((r, i) => [csvCell(r), ...t.counts[i]].join(',')),
  ].join('\n');
}
