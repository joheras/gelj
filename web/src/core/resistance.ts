// Summary of the panel of susceptibilities and genes: how many isolates are resistant (or carry a gene), overall and in
// each cluster of the dendrogram, and whether that changes with the cluster.
import { csvCell } from './csv';
import type { PanelColumn, PanelKind, PanelState } from './panel';
import { seededRandom } from './random';

/** Isolates with a result in a column. Those without one never count, not even in the total. */
export interface Tally {
  tested: number;
  /** Resistant (R), or with the gene. */
  positive: number;
  /** I results; never counted as resistant. Always 0 for a gene. */
  intermediate: number;
}

export interface FisherResult {
  p: number;
  method: 'exact' | 'monte-carlo';
}

export interface Association extends FisherResult {
  /** p adjusted for all the columns tested (Benjamini and Hochberg). */
  adjusted: number;
  /** Isolates and clusters with a result, i.e. the size of the table. */
  isolates: number;
  clusters: number;
}

export interface ResistanceIsolate {
  lanes: number[];
  /** Null without a cut-off, or when its lanes are in different clusters. */
  cluster: number | null;
  /** One state per column; a column with conflicting replicates is null. */
  states: PanelState[];
  /** Columns (indices) where its lanes have different values. */
  conflicts: number[];
  /** Drugs with a result, and those with R. */
  tested: number;
  resistant: number;
  /** Multiple antibiotic resistance index (Krumperman 1983): resistant / tested. Null when no drug was tested. */
  mar: number | null;
}

export interface ResistanceRow {
  header: string;
  kind: PanelKind;
  overall: Tally;
  /** One per cluster of `Resistance.clusters`. */
  clusters: Tally[];
  /** Isolates whose value is not understood; they count as not tested. */
  unread: number;
  /** Null when there is nothing to test: fewer than two clusters with results, or the same result in all of them. */
  association: Association | null;
}

export interface Resistance {
  isolates: ResistanceIsolate[];
  /** Clusters with two or more isolates, by their number in the dendrogram. Null without a cut-off. */
  clusters: { cluster: number; isolates: number }[] | null;
  /** Isolates (indices) whose lanes are in different clusters; they only count overall. */
  split: number[];
  /** Isolates alone in their cluster; they only count overall. */
  unclustered: number;
  rows: ResistanceRow[];
  /** Isolates resistant to 3 or more drugs, of those with at least 3 drugs tested. This is not MDR. */
  threeOrMore: { count: number; of: number };
}

/** Value of an isolate from those of its lanes. A value that is not understood does not agree with one that is. */
export function mergeStates(states: PanelState[]): { state: PanelState; conflict: boolean } {
  const known = new Set(states.filter((s) => s !== null));
  if (known.size > 1) return { state: null, conflict: true };
  return { state: [...known][0] ?? null, conflict: false };
}

function tally(states: PanelState[]): Tally {
  const count = (...wanted: PanelState[]) => states.filter((s) => wanted.includes(s)).length;
  return { tested: count('S', 'I', 'R', 'present', 'absent'), positive: count('R', 'present'), intermediate: count('I') };
}

/** Steps that the exact test may take; longer ones would block the page and are estimated by Monte Carlo. */
export const EXACT_STEPS = 300_000;
/** Random tables of the Monte Carlo estimate. */
export const MONTE_CARLO_TABLES = 20_000;
/** Tables as probable as the observed one count as extreme in spite of rounding, as in fisher.test of R. */
const TIES = 1e-7;

/** Log-factorials from 0 to n. */
function logFactorials(n: number): number[] {
  const f = [0];
  for (let i = 1; i <= n; i++) f.push(f[i - 1] + Math.log(i));
  return f;
}

/**
 * Fisher's exact test, two-sided, for a table of r rows and 2 columns (Freeman-Halton): probability, with the totals
 * fixed, of a table no more probable than the observed one. Null when a single row or column has data.
 *
 * The rows are added one by one, keeping the number of tables with each partial sum and probability, so equal ones are
 * followed only once. Beyond `maxSteps` a seeded Monte Carlo estimate is given instead, (extreme + 1) / (tables + 1).
 */
export function fisherTest(table: [number, number][], maxSteps = EXACT_STEPS): FisherResult | null {
  const rows = table.map(([a, b]) => [a, a + b]).filter(([, n]) => n > 0);
  const total = rows.reduce((s, [, n]) => s + n, 0);
  const first = rows.reduce((s, [a]) => s + a, 0);
  if (rows.length < 2 || first === 0 || first === total) return null;
  // The rarer column gives the same probabilities in fewer steps.
  const swap = 2 * first > total;
  const drawn = swap ? total - first : first;
  const f = logFactorials(total);
  const choose = (n: number, k: number) => f[n] - f[k] - f[n - k];
  const observed = rows.reduce((s, [a, n]) => s + choose(n, a), 0) + TIES;
  const p = exact(rows.map(([, n]) => n), drawn, choose, observed, maxSteps);
  if (p !== null) return { p, method: 'exact' };

  // A random table: the drawn isolates are taken from all of them without replacement.
  const random = seededRandom(1);
  const row = rows.flatMap(([, n], i) => Array<number>(n).fill(i));
  let extreme = 0;
  for (let t = 0; t < MONTE_CARLO_TABLES; t++) {
    const counts = Array<number>(rows.length).fill(0);
    for (let i = 0; i < drawn; i++) {
      const j = i + Math.floor(random() * (total - i));
      [row[i], row[j]] = [row[j], row[i]];
      counts[row[i]]++;
    }
    if (rows.reduce((s, [, n], i) => s + choose(n, counts[i]), 0) <= observed) extreme++;
  }
  return { p: (extreme + 1) / (MONTE_CARLO_TABLES + 1), method: 'monte-carlo' };
}

/** Exact p-value, or null when it needs more than `maxSteps`. */
function exact(sizes: number[], drawn: number, choose: (n: number, k: number) => number, observed: number, maxSteps: number): number | null {
  type Partial = Map<number, { log: number; tables: number }>;
  let sums = new Map<number, Partial>([[0, new Map([[0, { log: 0, tables: 1 }]])]]);
  let left = sizes.reduce((a, b) => a + b, 0);
  const total = left;
  let steps = 0;
  for (const n of sizes) {
    left -= n;
    const next = new Map<number, Partial>();
    for (const [sum, partial] of sums) {
      // The rows left must be able to complete the total.
      for (let k = Math.max(0, drawn - sum - left); k <= Math.min(n, drawn - sum); k++) {
        steps += partial.size;
        if (steps > maxSteps) return null;
        const ways = choose(n, k);
        const into: Partial = next.get(sum + k) ?? new Map();
        next.set(sum + k, into);
        for (const { log, tables } of partial.values()) {
          const l = log + ways;
          const key = Math.round(l * 1e9);
          const same = into.get(key);
          if (same) same.tables += tables;
          else into.set(key, { log: l, tables });
        }
      }
    }
    sums = next;
  }
  const all = choose(total, drawn);
  let p = 0;
  for (const { log, tables } of sums.get(drawn)?.values() ?? []) if (log <= observed) p += tables * Math.exp(log - all);
  return Math.min(1, p);
}

/** Adjusted p-values that control the false discovery rate (Benjamini and Hochberg 1995), in the order given. */
export function benjaminiHochberg(p: number[]): number[] {
  const order = p.map((_, i) => i).sort((a, b) => p[b] - p[a]);
  const adjusted: number[] = [];
  let lowest = 1;
  order.forEach((i, k) => {
    lowest = Math.min(lowest, (p[i] * p.length) / (p.length - k));
    adjusted[i] = lowest;
  });
  return adjusted;
}

/**
 * `isolates` = lanes of each isolate, as `groupIsolates` gives them, without the markers. `groups` = cluster of every
 * leaf; null without a cut-off.
 */
export function resistance(columns: PanelColumn[], isolates: number[][], groups: number[] | null): Resistance {
  const split: number[] = [];
  const list = isolates.map((lanes, k): ResistanceIsolate => {
    const merged = columns.map((c) => mergeStates(lanes.map((i) => c.states[i])));
    const found = new Set(groups ? lanes.map((i) => groups[i]) : []);
    if (found.size > 1) split.push(k);
    const states = merged.map((m) => m.state);
    const drugs = tally(states.filter((_, c) => columns[c].kind === 'sir'));
    return {
      lanes,
      cluster: found.size === 1 ? [...found][0] : null,
      states,
      conflicts: merged.flatMap((m, c) => (m.conflict ? [c] : [])),
      tested: drugs.tested,
      resistant: drugs.positive,
      mar: drugs.tested ? drugs.positive / drugs.tested : null,
    };
  });

  // Counted in isolates: the lanes of the dendrogram include markers and replicates.
  const sizes = new Map<number, number>();
  for (const { cluster } of list) if (cluster !== null) sizes.set(cluster, (sizes.get(cluster) ?? 0) + 1);
  const clusters = [...sizes]
    .filter(([, n]) => n >= 2)
    .sort((a, b) => a[0] - b[0])
    .map(([cluster, n]) => ({ cluster, isolates: n }));

  const rows = columns.map((column, c) => {
    const inClusters = clusters.map(({ cluster }) => tally(list.filter((s) => s.cluster === cluster).map((s) => s.states[c])));
    const withData = inClusters.filter((t) => t.tested > 0);
    return {
      header: column.header,
      kind: column.kind,
      overall: tally(list.map((s) => s.states[c])),
      clusters: inClusters,
      unread: list.filter((s) => s.states[c] === 'other').length,
      test: fisherTest(withData.map((t) => [t.positive, t.tested - t.positive])),
      size: { isolates: withData.reduce((s, t) => s + t.tested, 0), clusters: withData.length },
    };
  });
  const adjusted = benjaminiHochberg(rows.flatMap((r) => (r.test ? [r.test.p] : [])));
  let tested = 0;
  const enough = list.filter((s) => s.tested >= 3);
  return {
    isolates: list,
    clusters: groups ? clusters : null,
    split,
    unclustered: [...sizes.values()].filter((n) => n === 1).length,
    rows: rows.map(({ test, size, ...r }) => ({ ...r, association: test && { ...test, ...size, adjusted: adjusted[tested++] } })),
    threeOrMore: { count: enough.filter((s) => s.resistant >= 3).length, of: enough.length },
  };
}

const percent = (t: Tally) => (t.tested ? ((100 * t.positive) / t.tested).toFixed(1) : '');

/** "3/5 (60%)": the number tested is always shown, because the percentage means little without it. */
export const tallyText = (t: Tally): string => (t.tested ? `${t.positive}/${t.tested} (${Math.round((100 * t.positive) / t.tested)}%)` : 'not tested');

export const pText = (p: number): string => (p < 0.001 ? '<0.001' : p.toFixed(3));

/** One row per column of the panel and group of isolates. */
export function summaryCsv(r: Resistance): string {
  const line = (row: ResistanceRow, group: string, isolates: number, t: Tally) =>
    [csvCell(row.header), row.kind === 'sir' ? 'drug' : 'gene', csvCell(group), isolates, t.tested, t.positive, row.kind === 'sir' ? t.intermediate : '', percent(t)].join(',');
  return [
    'field,type,group,isolates,tested,resistant_or_present,intermediate,percent_of_tested',
    ...r.rows.flatMap((row) => [
      line(row, 'All', r.isolates.length, row.overall),
      ...(r.clusters ?? []).map((c, k) => line(row, `Cluster ${c.cluster}`, c.isolates, row.clusters[k])),
    ]),
  ].join('\n');
}

export function associationCsv(r: Resistance): string {
  return [
    'field,type,isolates,clusters,p,p_adjusted_bh,method',
    ...r.rows.map(({ header, kind, association: a }) =>
      [csvCell(header), kind === 'sir' ? 'drug' : 'gene', ...(a ? [a.isolates, a.clusters, a.p.toPrecision(4), a.adjusted.toPrecision(4), a.method] : ['', '', '', '', 'not tested'])].join(','),
    ),
  ].join('\n');
}

/** `name` = what to call an isolate; `lane` = name of a lane. */
export function isolatesCsv(r: Resistance, name: (s: ResistanceIsolate) => string, lane: (i: number) => string): string {
  return [
    'isolate,lanes,cluster,drugs_tested,drugs_resistant,mar_index,conflicting_fields',
    ...r.isolates.map((s, k) =>
      [
        csvCell(name(s)),
        csvCell(s.lanes.map(lane).join('; ')),
        r.split.includes(k) ? 'several' : (s.cluster ?? ''),
        s.tested,
        s.resistant,
        s.mar?.toFixed(3) ?? '',
        csvCell(s.conflicts.map((c) => r.rows[c].header).join('; ')),
      ].join(','),
    ),
  ].join('\n');
}
