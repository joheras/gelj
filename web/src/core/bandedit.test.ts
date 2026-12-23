import { describe, expect, it } from 'vitest';
import {
  bandProblem,
  bandsInRange,
  clampBand,
  copyBands,
  mapPositions,
  mergeBands,
  nearestBand,
  profilePeaks,
  removeIndices,
  setBand,
  snapToPeak,
  stepBand,
  toggleIndex,
  unionIndices,
} from './bandedit';

/** A profile of length n with Gaussian bands at the given positions. */
function profileWith(n: number, peaks: number[]): number[] {
  return Array.from({ length: n }, (_, i) => 20 + peaks.reduce((s, p) => s + 200 * Math.exp(-((i - p) ** 2) / 8), 0));
}

describe('profilePeaks and snapToPeak', () => {
  it('finds the peaks top to bottom', () => {
    expect(profilePeaks(profileWith(100, [70, 20, 45]))).toEqual([20, 45, 70]);
  });

  it('ignores small noise bumps', () => {
    const noisy = profileWith(100, [20, 70]).map((v, i) => v + (i % 10 === 5 ? 4 : 0));
    expect(profilePeaks(noisy)).toEqual([20, 70]);
    expect(profilePeaks(noisy, 2, 0).length).toBeGreaterThan(2);
  });

  it('snaps to the closest peak within the radius only', () => {
    const peaks = [20, 45, 70];
    expect(snapToPeak(23, peaks, 5)).toBe(20);
    expect(snapToPeak(42, peaks, 5)).toBe(45);
    expect(snapToPeak(32, peaks, 5)).toBe(32);
    expect(snapToPeak(32, peaks, 0)).toBe(32);
    expect(snapToPeak(57.5, peaks, 20)).toBe(45); // tie → upper peak
  });
});

describe('mapPositions', () => {
  it('keeps the relative position for lanes of different height', () => {
    expect(mapPositions([0, 50, 100], { y: 10, h: 101 }, { y: 0, h: 201 })).toEqual([0, 100, 200]);
  });

  it('keeps the image row with the absolute mapping, clamped to the target lane', () => {
    expect(mapPositions([5, 30, 90], { y: 10, h: 100 }, { y: 20, h: 60 }, 'absolute')).toEqual([0, 20, 59]);
  });

  it('clamps and rounds', () => {
    expect(clampBand(-3, 50)).toBe(0);
    expect(clampBand(12.6, 50)).toBe(13);
    expect(clampBand(80, 50)).toBe(49);
  });
});

describe('mergeBands and copyBands', () => {
  it('adds bands sorted, skipping near duplicates, and reports the added indices', () => {
    expect(mergeBands([10, 40], [41, 25, 60, 25])).toEqual({ bands: [10, 25, 40, 60], added: [1, 3] });
  });

  it('copies with relative mapping and snapping to the target peaks', () => {
    const target = { y: 0, h: 101, bands: [80] };
    const peaks = profilePeaks(profileWith(101, [22, 48, 80]));
    const res = copyBands([10, 25, 39], { y: 0, h: 51 }, target, peaks, { snapRadius: 4 });
    // 10→20 snaps to 22; 25→50 snaps to 48; 39→78 snaps to the existing band at 80 and is skipped.
    expect(res).toEqual({ bands: [22, 48, 80], added: [0, 1] });
  });

  it('replaces the bands of the target when asked', () => {
    const res = copyBands([10, 20], { y: 0, h: 50 }, { y: 0, h: 50, bands: [5, 30] }, [], { replace: true });
    expect(res).toEqual({ bands: [10, 20], added: [0, 1] });
  });
});

describe('selection helpers', () => {
  it('toggles, unions and removes indices', () => {
    expect(toggleIndex([1, 3], 2)).toEqual([1, 2, 3]);
    expect(toggleIndex([1, 2, 3], 2)).toEqual([1, 3]);
    expect(unionIndices([3, 1], [1, 2])).toEqual([1, 2, 3]);
    expect(removeIndices([10, 20, 30, 40], [0, 2])).toEqual([20, 40]);
  });

  it('selects the bands in a range and finds the nearest band', () => {
    const bands = [10, 20, 30, 40];
    expect(bandsInRange(bands, 35, 15)).toEqual([1, 2]);
    expect(nearestBand(bands, 23, 4)).toBe(1);
    expect(nearestBand(bands, 25, 5)).toBe(1);
    expect(nearestBand(bands, 15, 2)).toBe(-1);
  });
});

describe('editing bands in a table', () => {
  it('explains why a position cannot be used', () => {
    expect(bandProblem([10, 20], 15, 100)).toBeNull();
    expect(bandProblem([10, 20], 0, 100)).toBeNull();
    expect(bandProblem([10, 20], 99, 100)).toBeNull();
    for (const y of [NaN, -1, 100, 20]) expect(bandProblem([10, 20], y, 100)).toBeTruthy();
  });

  it('keeps the bands sorted when one is typed past another', () => {
    expect(setBand([10, 20, 30], 0, 25)).toEqual({ bands: [20, 25, 30], index: 1 });
    expect(setBand([10, 20, 30], 1, 21)).toEqual({ bands: [10, 21, 30], index: 1 });
  });

  it('moves a band without passing its neighbours or leaving the lane', () => {
    expect(stepBand([10, 20, 30], 1, 1, 100)).toEqual([10, 21, 30]);
    expect(stepBand([10, 20, 30], 1, 10, 100)).toEqual([10, 29, 30]);
    expect(stepBand([10, 20, 30], 0, -50, 100)).toEqual([0, 20, 30]);
    expect(stepBand([10, 20, 30], 2, 500, 100)).toEqual([10, 20, 99]);
    const tight = [10, 11, 12];
    expect(stepBand(tight, 1, 1, 100)).toBe(tight);
    expect(stepBand(tight, 1, -10, 100)).toBe(tight);
  });
});
