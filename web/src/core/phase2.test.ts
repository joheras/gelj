// Band tolerances that do not depend on the lanes compared, and calibration by interpolation.
import { describe, expect, it } from 'vitest';
import { matchBands } from './bandmatch';
import { Bootstrap, bootstrapData } from './bootstrap';
import { cluster } from './cluster';
import { fitCurve, LOG_INTERPOLATION } from './curvefit';
import { identify } from './identify';
import { BUILTIN_MARKERS } from './markers';
import { calibrated, calibrationErrors, interpolationHelps } from './normalise';
import { evaluatePoint, prepareScan } from './optimise';
import { seededRandom } from './random';
import { distanceMatrix, laneDistance } from './similarity';
import { absoluteTolerance, classDistances, comparable, laneClasses, largestDifference, suggestTolerance, toleranceProblem, type BandLane } from './tolerance';
import type { ToleranceMode } from './types';
import { parseBackup } from '../storage/backup';

const [ladder, lambda] = BUILTIN_MARKERS;
const lane = (mw: number[], positions = mw.map((_, i) => 10 * (i + 1)), marker = ladder): BandLane => ({
  norm: { mw, positions, height: marker.refHeight, profile: [] },
  exp: { markerId: marker.id },
});
const distances = (mode: ToleranceMode, lanes: BandLane[], percent: number) => {
  const c = lanes.map((l) => comparable(mode, l));
  return distanceMatrix('Dice', c, absoluteTolerance(mode, c, percent));
};

describe('tolerance in % of the weight of each band', () => {
  const a = lane([2600, 1400, 250, 150]);
  const b = lane([2600, 1400, 275, 175]);
  const wide = lane([3000, 100]);

  it('does not take 150 and 175 bp for the same band, whatever the other lanes are', () => {
    expect(distances('relative', [a, b], 1)[0][1]).toBeCloseTo(0.5);
    expect(distances('relative', [a, b, wide], 1)[0][1]).toBeCloseTo(0.5);
    // GelJ's tolerance is kept as it was: the third lane changes the similarity of the other two.
    expect(distances('range', [a, b], 1)[0][1]).toBeCloseTo(0.5);
    expect(distances('range', [a, b, wide], 1)[0][1]).toBeCloseTo(0);
  });
  it('is the ratio between the weights, in both directions and at any size', () => {
    for (const mw of [100, 48500]) {
      const near = distances('relative', [lane([mw]), lane([mw * 1.019])], 2);
      const far = distances('relative', [lane([mw]), lane([mw * 1.021])], 2);
      expect([near[0][1], near[1][0], far[0][1], far[1][0]]).toEqual([0, 0, 1, 1]);
    }
  });
  it('gives the same identification with a larger library', () => {
    const lib = (l: BandLane, type: string) => ({ item: type, type, lane: comparable('relative', l) });
    const settings = { similarity: 'Dice' as const, tolerance: 1, toleranceMode: 'relative' as const, cutoff: null };
    const small = identify(comparable('relative', a), [lib(b, 'B')], settings).hits[0];
    const large = identify(comparable('relative', a), [lib(b, 'B'), lib(wide, 'W')], settings).hits[0];
    expect(large.distance).toBe(small.distance);
    expect(large.bands).toEqual({ pairs: [[0, 0], [1, 1]], queryOnly: [2, 3], refOnly: [2, 3] });
  });
  it('is refused for positions and for weights without logarithm', () => {
    const table: BandLane = { ...a, exp: { markerId: null, bandTable: { file: '', layout: 'long', values: 'position' } } };
    expect(toleranceProblem('relative', [a, table], BUILTIN_MARKERS)).toMatch(/positions/);
    expect(toleranceProblem('relative', [a, lane([10, 0])], BUILTIN_MARKERS)).toMatch(/positive/);
    expect(toleranceProblem('relative', [a, b], BUILTIN_MARKERS)).toBeNull();
  });
});

describe('tolerance in % of the lane length', () => {
  it('compares positions, not weights', () => {
    const h = ladder.refHeight;
    const x = lane([500, 400], [0.5 * h, 0.6 * h]);
    const y = lane([900, 90], [0.509 * h, 0.611 * h]);
    expect(distances('position', [x, y], 1)[0][1]).toBeCloseTo(0.5);
  });
  it('is refused between markers, without a marker and for lanes that were not warped', () => {
    const a = lane([500]);
    const problem = (b: BandLane) => toleranceProblem('position', [a, b], BUILTIN_MARKERS);
    expect(problem(lane([500]))).toBeNull();
    expect(problem(lane([500], [10], lambda))).toMatch(/different markers/);
    expect(problem({ ...a, exp: { markerId: null } })).toMatch(/not normalised/);
    expect(problem({ ...a, norm: { ...a.norm, height: 333 } })).toMatch(/not normalised/);
  });
  it('orders the classes from the largest to the smallest weight', () => {
    const c = [lane([900, 300], [100, 400]), lane([890, 310], [102, 398])].map((l) => comparable('position', l));
    const m = laneClasses(c, 1);
    expect(m.classes).toEqual([895, 305]);
    expect(m.matrix).toEqual([[1, 1], [1, 1]]);
  });
});

describe('tolerance of new comparisons', () => {
  const table = (values: 'mw' | 'position'): BandLane => ({ ...lane([50]), exp: { markerId: null, bandTable: { file: '', layout: 'long', values } } });
  const suggest = (...lanes: BandLane[]) => suggestTolerance(lanes, BUILTIN_MARKERS);

  it('is a % of the lane length when the positions can be compared', () => {
    expect(suggest(lane([500]), lane([400]))).toEqual({ mode: 'position', value: 1.5 });
    expect(suggest(table('position'), table('position')).mode).toBe('position');
  });
  it('is a % of the weight between markers and for tables of weights', () => {
    expect(suggest(lane([500]), lane([500], [10], lambda))).toEqual({ mode: 'relative', value: 5 });
    expect(suggest(lane([500]), table('mw')).mode).toBe('relative');
  });
  it('is the one of GelJ when nothing else is possible', () => {
    expect(suggest(lane([500]), table('position'))).toEqual({ mode: 'range', value: 1 });
  });
});

describe('band classes', () => {
  // 100, 104 and 108: neighbours match and the three are one class, but 100 and 108 do not match.
  const lanes = [[100, 50], [104, 50], [108, 50]].map((mw) => comparable('relative', lane(mw)));
  const tol = absoluteTolerance('relative', lanes, 5);
  const pairs = distanceMatrix('Dice', lanes, tol);
  const classes = classDistances('Dice', laneClasses(lanes, tol).matrix);

  it('can differ from the comparison of each pair of lanes, and the difference is measured', () => {
    expect(largestDifference(pairs, classes)).toBeCloseTo(0.5);
    expect(largestDifference(pairs, pairs)).toBe(0);
  });
  it('are what the bootstrap resamples and the tolerance analysis scores', () => {
    const { matrix } = laneClasses(lanes, tol);
    const tree = cluster(classes, 'UPGMA');
    const bs = new Bootstrap(tree, 'Dice', 'UPGMA', bootstrapData('Dice', matrix, []));
    bs.run(50);
    expect(bs.support().get(tree)).toBe(100);
    const options = { method: 'Dice' as const, linkage: 'UPGMA' as const, mode: 'relative' as const, tolerances: [5], optimisations: [0], cutoff: 99 };
    expect(evaluatePoint(prepareScan(lanes, { ...options, classes: true }), 5, 0).clusters).toBe(1);
    expect(evaluatePoint(prepareScan(lanes, options), 5, 0).clusters).toBe(2);
    expect(evaluatePoint(prepareScan(lanes, options), 5, 0).cophenetic).not.toBeNull();
  });
});

describe('formation of the band classes', () => {
  const random = seededRandom(5);
  const gels = Array.from({ length: 30 }, () => Array.from({ length: 8 }, () => Array.from({ length: 12 }, () => 100 * random())));

  it('keeps together a band measured with small errors, wherever the largest one is', () => {
    expect(matchBands([[10.9], [10], [9.2], [10.1]], 1).matrix).toEqual([[1], [1], [1], [1]]);
  });
  it('joins two lanes only where their bands match', () => {
    expect(matchBands([[10], [11]], 1).classes).toEqual([10.5]);
    expect(matchBands([[10], [11.01]], 1).classes).toEqual([11.01, 10]);
  });
  it('keeps every band, one per lane and class, within the tolerance of the class', () => {
    for (const lanes of gels) {
      const { classes, matrix } = matchBands(lanes, 1.5);
      lanes.forEach((bands, i) => {
        const own = classes.filter((_, k) => matrix[i][k]);
        expect(own.length).toBe(bands.length);
        [...bands].sort((a, b) => b - a).forEach((v, k) => expect(Math.abs(v - own[k])).toBeLessThan(1.5 + 1e-6));
      });
    }
  });
  it('does not depend on the order of the lanes', () => {
    for (const lanes of gels) {
      const back = matchBands([...lanes].reverse(), 1.5);
      expect(back.matrix.reverse()).toEqual(matchBands(lanes, 1.5).matrix);
    }
  });
});

describe('interpolation between the marker bands', () => {
  it('passes through every band and never goes up', () => {
    for (const m of BUILTIN_MARKERS) {
      const fit = fitCurve(m.refPositions, m.mw, LOG_INTERPOLATION);
      m.refPositions.forEach((p, i) => expect(fit.evaluate(p)).toBeCloseTo(m.mw[i], 6));
      let last = Infinity;
      for (let p = 0; p <= m.refHeight; p++) {
        const v = fit.evaluate(p);
        expect(v).toBeGreaterThan(0);
        expect(v).toBeLessThan(last);
        last = v;
      }
    }
  });
  it('recovers an exponential migration exactly, also beyond the bands', () => {
    const f = (x: number) => 5000 * Math.exp(-0.01 * x);
    const x = [50, 80, 200, 260];
    const fit = fitCurve(x, x.map(f), LOG_INTERPOLATION);
    for (const p of [10, 65, 150, 255, 300]) expect(fit.evaluate(p) / f(p)).toBeCloseTo(1, 9);
  });
  it('shows the errors that the R² of the stored curves hides', () => {
    const stored = calibrationErrors(ladder);
    expect(fitCurve(ladder.refPositions, ladder.mw, ladder.fitMethod).rSquared).toBeGreaterThan(0.997);
    expect(stored[stored.length - 1].own).toBeGreaterThan(50);
    const interpolated = calibrationErrors(calibrated(ladder, LOG_INTERPOLATION));
    expect(Math.max(...interpolated.map((e) => Math.abs(e.own)))).toBeLessThan(1e-6);
    expect(interpolated[0].leftOut).toBeNull();
    expect(Math.max(...interpolated.map((e) => Math.abs(e.leftOut ?? 0)))).toBeGreaterThan(0);
  });
  it('is proposed only for the markers where it is likely to be better', () => {
    // Checked on the Lambda ladders of real gels, where the stored curve has smaller errors.
    expect(BUILTIN_MARKERS.map(interpolationHelps)).toEqual([true, false, true, true]);
  });
  it('is only used where it is chosen', () => {
    expect(calibrated(ladder, undefined)).toBe(ladder);
    expect(laneDistance('Dice', { mw: [100], profile: [] }, { mw: [101], profile: [] }, 1)).toBe(0);
  });
});

describe('backups', () => {
  const comparison = { id: 'c', name: 'C', laneRefs: ['e/1', 'e/2'], similarity: 'Dice', linkage: 'UPGMA', tolerance: 1.5, fields: [], output: 'dendrogram' };
  const parse = (extra: object) => parseBackup({ format: 'gelj-web', version: 1, comparisons: [{ ...comparison, ...extra }] }).comparisons[0];

  it('keep the kind of tolerance, and add none to older comparisons', () => {
    expect(parse({ toleranceMode: 'position', bandClasses: true })).toMatchObject({ toleranceMode: 'position', bandClasses: true });
    expect(parse({})).not.toHaveProperty('toleranceMode');
    expect(parse({ toleranceMode: 'other', bandClasses: 'yes' })).not.toHaveProperty('bandClasses');
  });
  it('keep the calibration of the experiments', () => {
    const image = 'data:image/png;base64,AAAA';
    const read = (extra: object) => parseBackup({ format: 'gelj-web', version: 1, experiments: [{ id: 'e', image, lanes: [], normalised: [], ...extra }] }).experiments[0];
    expect(read({ fitMethod: LOG_INTERPOLATION }).fitMethod).toBe(LOG_INTERPOLATION);
    expect(read({})).not.toHaveProperty('fitMethod');
  });
});
