// How far apart two bands can be and still count as the same band.
//
// GelJ measures it in molecular-weight units, as a percentage of the range of every compared lane: strict for
// large fragments, lax for small ones, and different when other lanes are added. The two other modes do not
// depend on the lanes compared. Bands are matched on a coordinate (`ComparableLane.match`) that grows with the
// molecular weight and on which the tolerance is the same everywhere.
import { matchBands } from './bandmatch';
import { binaryDistance } from './bootstrap';
import { mwTolerance, type ComparableLane } from './similarity';
import type { Experiment, Marker, NormalisedLane, SimilarityMethod, ToleranceMode } from './types';

/**
 * `start`: percentage proposed when the mode is chosen, since the same number means something else in each. On the
 * published PFGE gels of docs/improvement-study.md, 1.5% of the length and 5% of the weight gave the published types.
 */
export const TOLERANCE_MODES: { id: ToleranceMode; label: string; unit: string; start: number }[] = [
  { id: 'range', label: '% of the molecular-weight range (GelJ)', unit: 'of the molecular-weight range', start: 1 },
  { id: 'relative', label: '% of the weight of each band', unit: 'of the weight of each band', start: 5 },
  { id: 'position', label: '% of the lane length (same marker only)', unit: 'of the lane length', start: 1.5 },
];

/**
 * Settings of PulseNet to compare PFGE patterns ("Performing Comparisons in BioNumerics", PulseNet International:
 * Dice, UPGMA, optimisation 1.5 % and position tolerance 1.5 %, as in BioNumerics, of the length of the lane).
 */
export const PULSENET = { similarity: 'Dice', linkage: 'UPGMA', tolerance: { value: 1.5, mode: 'position' }, optimisation: 1.5 } as const;

export interface BandLane {
  norm: Pick<NormalisedLane, 'mw' | 'positions' | 'height' | 'profile' | 'uncertain'>;
  exp: Pick<Experiment, 'markerId' | 'bandTable'>;
}

/** Scale on which the band positions of a lane can be compared with those of other lanes; null when they cannot. */
function positionScale({ norm, exp }: BandLane, markers: Marker[]): string | null {
  if (exp.bandTable) return exp.bandTable.values === 'position' ? 'table' : null;
  const marker = markers.find((m) => m.id === exp.markerId);
  // Lanes that could not be warped onto the marker keep the size they had on the gel.
  return marker && Math.max(1, Math.round(marker.refHeight)) === norm.height ? marker.id : null;
}

/** Why the bands of these lanes cannot be matched with a mode; null when they can. */
export function toleranceProblem(mode: ToleranceMode, lanes: BandLane[], markers: Marker[]): string | null {
  if (mode === 'relative') {
    if (lanes.some((l) => l.exp.bandTable?.values === 'position'))
      return 'Some lanes have band positions instead of molecular weights: a tolerance in % of the weight of each band cannot be used with them.';
    if (lanes.some((l) => l.norm.mw.some((v) => !(v > 0))))
      return 'Some bands have no positive molecular weight: a tolerance in % of the weight of each band cannot be used with them.';
  }
  if (mode === 'position') {
    const scales = new Set(lanes.map((l) => positionScale(l, markers)));
    if (scales.has(null)) return 'Some lanes are not normalised with a marker: a tolerance in % of the lane length cannot be used with them.';
    if (scales.size > 1)
      return 'The lanes were normalised with different markers, so their positions cannot be compared. Use a tolerance in % of the weight of each band.';
  }
  return null;
}

export interface Tolerance {
  value: number;
  mode: ToleranceMode;
}

/**
 * Tolerance of new comparisons: % of the lane length for lanes of one marker, % of the weight of each band for the
 * rest, and GelJ's only where neither can be used.
 */
export function suggestTolerance(lanes: BandLane[], markers: Marker[]): Tolerance {
  const mode = (['position', 'relative'] as const).find((m) => !toleranceProblem(m, lanes, markers)) ?? 'range';
  return { mode, value: TOLERANCE_MODES.find((m) => m.id === mode)!.start };
}

/** Lane ready to be compared with `mode` (see toleranceProblem). */
export function comparable(mode: ToleranceMode, { norm, exp }: BandLane): ComparableLane {
  const lane: ComparableLane = { mw: norm.mw, profile: norm.profile };
  if (norm.uncertain?.length) lane.uncertain = norm.uncertain;
  if (mode === 'relative') lane.match = norm.mw.map(Math.log);
  if (mode === 'position') lane.match = exp.bandTable ? norm.mw.map((v) => -v) : norm.positions.map((p) => (-100 * p) / norm.height);
  return lane;
}

/** Tolerance (or optimisation) of `percent` in the units of the coordinate of `mode`. */
export function absoluteTolerance(mode: ToleranceMode, lanes: ComparableLane[], percent: number): number {
  if (mode === 'relative') return Math.log(1 + percent / 100);
  if (mode === 'position') return percent;
  return mwTolerance(lanes, percent);
}

/** Tolerance as displayed; `absolute` is only informative for the molecular-weight range. */
export function toleranceText(mode: ToleranceMode, percent: number, absolute: number): string {
  const unit = TOLERANCE_MODES.find((m) => m.id === mode)!.unit;
  return mode === 'range' ? `${percent}% ${unit} (±${Number(absolute.toPrecision(4))})` : `±${percent}% ${unit}`;
}

/** Mode as written after the percentage in titles and file names (nothing for GelJ's, as always). */
export function toleranceSuffix(mode: ToleranceMode): string {
  return mode === 'relative' ? ' of weight' : mode === 'position' ? ' of length' : '';
}

/** Distances computed from the band classes, the characters that the band matrix exports and the bootstrap resamples. */
export function classDistances(method: SimilarityMethod, matrix: number[][]): number[][] {
  return matrix.map((x, i) => matrix.map((y, j) => (i === j ? 0 : binaryDistance(method, x, y))));
}

/** Largest difference between two distance matrices. */
export function largestDifference(a: number[][], b: number[][]): number {
  let max = 0;
  a.forEach((row, i) => row.forEach((v, j) => (max = Math.max(max, Math.abs(v - b[i][j])))));
  return max;
}

/** Band classes of lanes compared with any mode, headed by their mean molecular weight. */
export function laneClasses(lanes: ComparableLane[], tolerance: number) {
  return matchBands(lanes.map((l) => l.match ?? l.mw), tolerance, lanes.map((l) => l.mw), lanes.map((l) => l.uncertain ?? []));
}
