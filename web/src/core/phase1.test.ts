// Results that used to be wrong without any warning.
import { describe, expect, it } from 'vitest';
import { guessComma, guessMapping, parseDelimited, readBandTable } from './bandtable';
import { Bootstrap, bootstrapData, seededRandom } from './bootstrap';
import { cluster, dependsOnOrder } from './cluster';
import { csvCell } from './csv';
import { invert, looksDark } from './image';
import { BUILTIN_MARKERS } from './markers';
import { MARKER_MISMATCH, spacingDeviation } from './normalise';
import { distanceMatrix, laneDistance } from './similarity';
import { SAMPLE_PROFILES, syntheticGel } from './synthetic';
import { readZip } from './zip';

const read = (text: string) => {
  const t = parseDelimited(text);
  const r = readBandTable(t, guessMapping(t));
  return { values: r.lanes.map((l) => l.values), text: r.issues.map((i) => i.message).join('\n') };
};

describe('numbers of band tables', () => {
  it('reads "2,600" as thousands and says so', () => {
    const r = read('Lane\tBands\nA\t2,600; 1,400; 850\nB\t2,600; 900');
    expect(r.values).toEqual([[2600, 1400, 850], [2600, 900]]);
    expect(r.text).toMatch(/read as thousands/);
  });
  it('keeps decimal commas when the table has them', () => {
    expect(guessComma(['48,5', '2,600'])).toEqual({ style: 'decimal', ambiguous: false });
    expect(read('Lane\tBands\nA\t48,5; 23,125\nB\t97,0').values).toEqual([[48.5, 23.125], [97]]);
  });
  it('converts mixed units to base pairs, and leaves a single unit as it is', () => {
    const r = read('Lane\tBands\nA\t1.5 kb; 850 bp\nB\t2kb; 400bp');
    expect(r.values).toEqual([[1500, 850], [2000, 400]]);
    expect(r.text).toMatch(/different units/);
    expect(read('Lane\tBands\nA\t48.5 kb; 97 kb\nB\t145.5 kb').values).toEqual([[97, 48.5], [145.5]]);
  });
  it('reads thousands in the headers of a band-class matrix', () => {
    expect(read('Lane\t2,600\t1,400\t850\nA\t1\t0\t1\nB\t1\t1\t0').values).toEqual([[2600, 850], [2600, 1400]]);
  });
});

describe('comparison safeguards', () => {
  it('does not take two lanes without bands as identical', () => {
    expect(laneDistance('Dice', { mw: [], profile: [] }, { mw: [], profile: [] }, 1)).toBe(1);
  });

  it('detects trees that depend on the order of the lanes', () => {
    const tied = [[0, 0.2, 0.4], [0.2, 0, 0.2], [0.4, 0.2, 0]];
    expect(dependsOnOrder(tied, cluster(tied, 'UPGMA'), 'UPGMA')).toBe(true);
    const clear = [[0, 0.1, 0.4], [0.1, 0, 0.3], [0.4, 0.3, 0]];
    expect(dependsOnOrder(clear, cluster(clear, 'UPGMA'), 'UPGMA')).toBe(false);
    const same = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    expect(dependsOnOrder(same, cluster(same, 'UPGMA'), 'UPGMA')).toBe(false);
  });

  it('gives no support to the order in which identical lanes were joined', () => {
    const m = [[1, 1, 1, 0, 0, 1], [1, 1, 1, 0, 0, 1], [1, 1, 1, 0, 0, 1], [1, 0, 0, 1, 1, 1]];
    const d = distanceMatrix('Dice', m.map((r) => ({ mw: r.flatMap((v, i) => (v ? [100 * (i + 1)] : [])), profile: [] })), 1);
    const tree = cluster(d, 'UPGMA');
    const b = new Bootstrap(tree, 'Dice', 'UPGMA', bootstrapData('Dice', m, []));
    b.run(50);
    const sizes = [...b.support().keys()].map((n) => n.size).sort();
    expect(sizes).toEqual([3, 4]);
  });

  it('does not support the branches of unrelated curves', () => {
    const r = seededRandom(5);
    const support: number[] = [];
    for (let rep = 0; rep < 8; rep++) {
      const profiles = Array.from({ length: 8 }, () => {
        const c = Array.from({ length: 10 }, () => 30 + r() * 540);
        return Array.from({ length: 605 }, (_, y) => 20 + c.reduce((s, x) => s + 180 * Math.exp(-((y - x) ** 2) / 72), 0));
      });
      const tree = cluster(distanceMatrix('Pearson correlation', profiles.map((profile) => ({ mw: [], profile })), 0), 'UPGMA');
      const b = new Bootstrap(tree, 'Pearson correlation', 'UPGMA', bootstrapData('Pearson correlation', [], profiles));
      b.run(60);
      for (const [n, s] of b.support()) if (n !== tree) support.push(s);
    }
    expect(support.filter((s) => s >= 70).length / support.length).toBeLessThan(0.2);
  });
});

describe('gel checks', () => {
  it('recognises the background, also of an inverted gel', () => {
    const { image } = syntheticGel(BUILTIN_MARKERS[0], SAMPLE_PROFILES, { seed: 1 });
    expect(looksDark(image)).toBe(true);
    expect(looksDark(invert(image))).toBe(false);
  });
  it('tells a gel run with another marker', () => {
    const [ladder, lambda] = BUILTIN_MARKERS;
    expect(spacingDeviation(ladder.refPositions, ladder.refPositions.map((p) => 20 + 0.7 * p))).toBeCloseTo(0);
    expect(spacingDeviation(lambda.refPositions.slice(0, 14), ladder.refPositions)).toBeGreaterThan(MARKER_MISMATCH);
    expect(spacingDeviation([1, 2], [1, 2])).toBeNull();
  });
});

describe('files', () => {
  it('neutralises formulas in CSV cells but not numbers or signs', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect([csvCell('-1.5'), csvCell('-'), csvCell('ST 3')]).toEqual(['"-1.5"', '"-"', '"ST 3"']);
  });
  it('refuses a small ZIP that expands to hundreds of megabytes', async () => {
    const zeros = new Blob(Array.from({ length: 270 }, () => new Uint8Array(1024 * 1024)));
    const data = new Uint8Array(await new Response(zeros.stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    const zip = new Uint8Array(31 + data.length + 47 + 22);
    const v = new DataView(zip.buffer);
    const central = 31 + data.length;
    const end = central + 47;
    v.setUint32(0, 0x04034b50, true);
    v.setUint16(26, 1, true);
    zip.set(data, 31);
    v.setUint32(central, 0x02014b50, true);
    v.setUint16(central + 10, 8, true);
    v.setUint32(central + 20, data.length, true);
    v.setUint16(central + 28, 1, true);
    zip[30] = zip[central + 46] = 97;
    v.setUint32(end, 0x06054b50, true);
    v.setUint16(end + 10, 1, true);
    v.setUint32(end + 16, central, true);
    await expect(readZip(zip)).rejects.toThrow(/too large/);
  }, 20000);
});
