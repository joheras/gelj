// Pure helpers for manual band editing in the assistant: snapping to profile peaks, multi-selection of
// bands and copying bands from one lane to others.
import { findMaxima } from './peaks';
import type { Lane } from './types';

/** Vertical extent of a lane in the image (band positions are measured from `y`). */
export interface LaneSpan {
  y: number;
  h: number;
}

/** How a band position is carried from one lane to another. */
export type CopyMapping = 'relative' | 'absolute';

/**
 * Local maxima of a lane profile (any intensity), sorted top to bottom: the candidates for snapping. A peak
 * must rise by `tolerance` and by `minProminence` × the profile's range above its valleys, so that noise
 * bumps do not attract bands.
 */
export function profilePeaks(profile: number[], tolerance = 2, minProminence = 0.05): number[] {
  if (profile.length === 0) return [];
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of profile) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return findMaxima(profile, Math.max(tolerance, minProminence * (hi - lo)), true).sort((a, b) => a - b);
}

/** The peak closest to `y` if it is within `radius`, otherwise `y` itself. Ties go to the upper peak. */
export function snapToPeak(y: number, peaks: number[], radius: number): number {
  let best = y;
  let bestDist = Infinity;
  for (const p of peaks) {
    const d = Math.abs(p - y);
    if (d <= radius && d < bestDist) {
      best = p;
      bestDist = d;
    }
  }
  return best;
}

/** Rounds a position and keeps it inside a lane of height `h`. */
export function clampBand(y: number, h: number): number {
  return Math.max(0, Math.min(Math.max(0, h - 1), Math.round(y)));
}

/** Why a band cannot be put at `y` in a lane of height `h` with these bands, or null. */
export function bandProblem(bands: number[], y: number, h: number): string | null {
  if (!Number.isFinite(y)) return 'Type a number.';
  if (y < 0 || y > h - 1) return `The position must be between 0 and ${Math.max(0, Math.ceil(h) - 1)}.`;
  return bands.includes(y) ? `There is already a band at ${y}.` : null;
}

/** Moves a band to `y`, keeping them sorted. Returns its new index too. */
export function setBand(bands: number[], index: number, y: number): { bands: number[]; index: number } {
  const next = bands.map((b, i) => (i === index ? y : b)).sort((a, b) => a - b);
  return { bands: next, index: next.indexOf(y) };
}

/** Moves a band by `delta` px, stopping next to its neighbours and at the ends of the lane. */
export function stepBand(bands: number[], index: number, delta: number, h: number): number[] {
  const lo = index > 0 ? bands[index - 1] + 1 : 0;
  const hi = index < bands.length - 1 ? bands[index + 1] - 1 : clampBand(h, h);
  const y = Math.max(lo, Math.min(hi, clampBand(bands[index] + delta, h)));
  // Between two neighbours without room, or already against one: it stays.
  if (lo > hi || Math.sign(y - bands[index]) !== Math.sign(delta)) return bands;
  return bands.map((b, i) => (i === index ? y : b));
}

/**
 * Maps band positions of a source lane onto a target lane: `relative` keeps the same fraction of the lane
 * height (lanes of different length or start), `absolute` keeps the same row of the image.
 */
export function mapPositions(bands: number[], from: LaneSpan, to: LaneSpan, mapping: CopyMapping = 'relative'): number[] {
  return bands.map((b) => {
    const y =
      mapping === 'absolute'
        ? from.y + b - to.y
        : from.h > 1 && to.h > 1
          ? (b / (from.h - 1)) * (to.h - 1)
          : b;
    return clampBand(y, to.h);
  });
}

/**
 * Adds bands to a lane, ignoring those closer than `minDistance` to a band already there (or to another
 * added one). Returns the sorted bands and the indices (in them) of the bands that were added.
 */
export function mergeBands(existing: number[], added: number[], minDistance = 2): { bands: number[]; added: number[] } {
  const kept = existing.slice();
  const fresh: number[] = [];
  for (const y of added) {
    if (kept.some((b) => Math.abs(b - y) < minDistance)) continue;
    kept.push(y);
    fresh.push(y);
  }
  const bands = kept.sort((a, b) => a - b);
  const indices: number[] = [];
  for (const y of fresh) indices.push(bands.indexOf(y));
  return { bands, added: indices.sort((a, b) => a - b) };
}

export interface CopyOptions {
  mapping?: CopyMapping;
  /** Snap each copied band to the nearest peak of the target profile within this distance (px); 0 = off. */
  snapRadius?: number;
  /** Replace the bands of the target instead of adding to them. */
  replace?: boolean;
  minDistance?: number;
}

/**
 * Copies bands (positions in the source lane) to a target lane. `targetPeaks` are the target's profile
 * peaks, used when snapping. Returns the new bands of the target and the indices of the copied ones.
 */
export function copyBands(
  bands: number[],
  from: LaneSpan,
  target: LaneSpan & { bands: number[] },
  targetPeaks: number[],
  { mapping = 'relative', snapRadius = 0, replace = false, minDistance = 2 }: CopyOptions = {},
): { bands: number[]; added: number[] } {
  const mapped = mapPositions(bands, from, target, mapping).map((y) =>
    snapRadius > 0 ? snapToPeak(y, targetPeaks, snapRadius) : y,
  );
  return mergeBands(replace ? [] : target.bands, mapped, minDistance);
}

// ---- Multi-selection ---------------------------------------------------------------------------

/** Adds `index` to a selection, or removes it if it is already there. Sorted result. */
export function toggleIndex(selection: number[], index: number): number[] {
  return selection.includes(index)
    ? selection.filter((i) => i !== index)
    : [...selection, index].sort((a, b) => a - b);
}

/** Indices of the bands between two positions (in any order, both included). */
export function bandsInRange(bands: number[], y0: number, y1: number): number[] {
  const lo = Math.min(y0, y1);
  const hi = Math.max(y0, y1);
  const out: number[] = [];
  bands.forEach((b, i) => {
    if (b >= lo && b <= hi) out.push(i);
  });
  return out;
}

/** Union of two selections, sorted and without duplicates. */
export function unionIndices(a: number[], b: number[]): number[] {
  return [...new Set([...a, ...b])].sort((x, y) => x - y);
}

/** The bands left after removing the given indices. */
export function removeIndices(bands: number[], indices: number[]): number[] {
  const drop = new Set(indices);
  return bands.filter((_, i) => !drop.has(i));
}

/** The index of the band closest to `y` within `radius`, or -1. */
export function nearestBand(bands: number[], y: number, radius: number): number {
  let best = -1;
  let bestDist = Infinity;
  bands.forEach((b, i) => {
    const d = Math.abs(b - y);
    if (d <= radius && d < bestDist) {
      best = i;
      bestDist = d;
    }
  });
  return best;
}

// ---- Doubtful bands ----------------------------------------------------------------------------

/** The lane without the doubts about bands that it no longer has (markers cannot have any). */
export function pruneDoubts(lane: Lane): Lane {
  if (!lane.uncertain) return lane;
  const kept = lane.isReference ? [] : lane.uncertain.filter((y) => lane.bands.includes(y));
  if (kept.length === lane.uncertain.length && kept.length > 0) return lane;
  const { uncertain: _u, ...rest } = lane;
  void _u;
  return kept.length ? { ...rest, uncertain: kept } : rest;
}

/** Doubtful bands of a lane after its band at `from` moves to `to`. */
export function movedDoubts(lane: Lane, from: number, to: number): Pick<Lane, 'uncertain'> {
  return lane.uncertain ? { uncertain: lane.uncertain.map((y) => (y === from ? to : y)) } : {};
}

/** Marks some bands as doubtful or, if all of them already are, as firm. */
export function toggleDoubts(lane: Lane, indices: number[]): Lane {
  const ys = indices.map((i) => lane.bands[i]).filter((y) => y !== undefined);
  const now = new Set(lane.uncertain);
  const all = ys.every((y) => now.has(y));
  for (const y of ys) if (all) now.delete(y); else now.add(y);
  return pruneDoubts({ ...lane, uncertain: [...now].sort((a, b) => a - b) });
}
