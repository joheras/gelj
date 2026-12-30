// Band matching across lanes: band classes and the binary (presence/absence) matrix used by
// population-genetics and phylogenetics software.
import { csvCell } from './csv';

/** Value of the matrix where a lane has a doubtful band: missing data, written as `?`. */
export const UNKNOWN_BAND = -1;

const character = (v: number) => (v === UNKNOWN_BAND ? '?' : v);

export interface BandMatching {
  /** Mean molecular weight of each band class, from largest to smallest. */
  classes: number[];
  /** matrix[lane][class] = 1 when the lane has a band in that class, UNKNOWN_BAND when it only has a doubtful one. */
  matrix: number[][];
}

interface BandClass {
  /** Bands from largest to smallest. */
  values: number[];
  sum: number;
  weights: number[];
  lanes: Set<number>;
}

/**
 * Distance between the centres of two neighbouring classes, or Infinity when they cannot be one class: they share a
 * lane, no band of one matches the other, or a band would be further than the tolerance from the common centre.
 */
function mergeGap(a: BandClass, b: BandClass, limit: number): number {
  const lowest = a.values[a.values.length - 1];
  const highest = b.values[0];
  if (lowest - highest > limit) return Infinity;
  const centre = (a.sum + b.sum) / (a.values.length + b.values.length);
  if (a.values[0] - centre > limit || centre - b.values[b.values.length - 1] > limit) return Infinity;
  for (const lane of b.lanes) if (a.lanes.has(lane)) return Infinity;
  return a.sum / a.values.length - b.sum / b.values.length;
}

/**
 * Groups the bands of every lane into band classes. Each band starts as a class and the two neighbouring classes with
 * the closest centres are joined while that is possible (see `mergeGap`). A class never has two bands of a lane, and all
 * its bands are within `tolerance` of its mean, so two of them can be further apart than the tolerance.
 * When the bands are matched on another coordinate than their molecular weight, `weights` gives the latter.
 * Doubtful bands (`uncertain`: their indices in each lane) do not form classes: they only make unknown the closest class
 * within the tolerance.
 */
export function matchBands(lanes: number[][], tolerance: number, weights: number[][] = lanes, uncertain: number[][] = []): BandMatching {
  const groups: BandClass[] = lanes
    .flatMap((bands, lane) => bands.flatMap((v, i) => (uncertain[lane]?.includes(i) ? [] : [{ values: [v], sum: v, weights: [weights[lane][i]], lanes: new Set([lane]) }])))
    .sort((a, b) => b.sum - a.sum);
  // Rounding must not decide which bands match, nor which of two equal gaps goes first.
  const eps = 1e-9 * Math.max(tolerance, 1e-6);
  const limit = tolerance + eps;
  const gapAfter = (k: number) => (k >= 0 && k + 1 < groups.length ? mergeGap(groups[k], groups[k + 1], limit) : Infinity);
  const gaps = groups.map((_, k) => gapAfter(k));
  for (;;) {
    let best = -1;
    for (let k = 0; k < gaps.length; k++) if (gaps[k] < (best < 0 ? Infinity : gaps[best] - eps)) best = k;
    if (best < 0) break;
    const [a, b] = [groups[best], groups[best + 1]];
    groups.splice(best, 2, {
      values: [...a.values, ...b.values],
      sum: a.sum + b.sum,
      weights: [...a.weights, ...b.weights],
      lanes: new Set([...a.lanes, ...b.lanes]),
    });
    gaps.splice(best, 1);
    if (best > 0) gaps[best - 1] = gapAfter(best - 1);
    gaps[best] = gapAfter(best);
  }
  const matrix: number[][] = lanes.map((_, lane) => groups.map((g) => (g.lanes.has(lane) ? 1 : 0)));
  uncertain.forEach((indices, lane) => {
    for (const i of indices) {
      let best = -1;
      let gap = limit;
      groups.forEach((g, k) => {
        const d = Math.abs(g.sum / g.values.length - lanes[lane][i]);
        if (matrix[lane][k] === 0 && d <= gap) [best, gap] = [k, d];
      });
      if (best >= 0) matrix[lane][best] = UNKNOWN_BAND;
    }
  });
  return { classes: groups.map((g) => g.weights.reduce((x, y) => x + y, 0) / g.weights.length), matrix };
}

export function formatMw(v: number): string {
  return Number(v.toPrecision(4)).toString();
}

/** CSV with one row per lane and one column per band class (headed by its mean molecular weight). */
export function bandMatrixCsv(m: BandMatching, names: string[], extra: { header: string; values: string[] }[] = []): string {
  const q = csvCell;
  const head = [q('Lane'), ...extra.map((e) => q(e.header)), ...m.classes.map(formatMw)].join(',');
  const rows = m.matrix.map((row, i) => [q(names[i]), ...extra.map((e) => q(e.values[i] ?? '')), ...row.map(character)].join(','));
  return [head, ...rows].join('\n');
}

/** NEXUS data block with standard 0/1 characters (readable by PAUP*, SplitsTree, MrBayes, Mesquite…). */
export function bandMatrixNexus(m: BandMatching, names: string[], note = ''): string {
  const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
  const labels = m.classes.map((v) => q(`${formatMw(v)}`)).join(' ');
  return [
    '#NEXUS',
    `[Band-matching table exported by GelJ Web${note ? ` (${note.replace(/[[\]]/g, '')})` : ''}: 1 = band present, 0 = absent${m.matrix.some((r) => r.includes(UNKNOWN_BAND)) ? ', ? = doubtful' : ''}]`,
    'BEGIN TAXA;',
    `  DIMENSIONS NTAX=${names.length};`,
    `  TAXLABELS ${names.map(q).join(' ')};`,
    'END;',
    'BEGIN CHARACTERS;',
    `  DIMENSIONS NCHAR=${m.classes.length};`,
    '  FORMAT DATATYPE=STANDARD SYMBOLS="01" MISSING=? GAP=-;',
    `  CHARLABELS ${labels};`,
    '  MATRIX',
    ...m.matrix.map((row, i) => `    ${q(names[i])} ${row.map(character).join('')}`),
    '  ;',
    'END;',
    '',
  ].join('\n');
}
