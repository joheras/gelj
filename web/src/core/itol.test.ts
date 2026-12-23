import { describe, expect, it } from 'vitest';
import { cluster } from './cluster';
import { itolFiles, itolIds } from './itol';
import { metaStrip } from './metastrips';
import { readZip, writeZip } from './zip';

describe('colour strips', () => {
  it('gives a colour to each value, ignoring case and spaces', () => {
    const s = metaStrip('Country', ['Spain', 'france', ' spain ', '', 'France']);
    expect(s.legend.map((l) => [l.label, l.count])).toEqual([['france', 2], ['Spain', 2]]);
    expect(s.colours[0]).toBe(s.colours[2]);
    expect(s.colours[1]).toBe(s.colours[4]);
    expect(s.colours[0]).not.toBe(s.colours[1]);
    expect(s.colours[3]).toBeNull();
    expect(s.empty).toBe(1);
  });

  it('sorts numbers by value', () => {
    expect(metaStrip('MLST', ['ST10', 'ST9', 'ST253']).legend.map((l) => l.label)).toEqual(['ST9', 'ST10', 'ST253']);
  });

  it('never repeats a colour: the less frequent values share a grey', () => {
    const values = [...Array.from({ length: 12 }, (_, i) => `v${i}`), 'v11', 'v10'];
    for (const [grey, n] of [[false, 9], [true, 5]] as const) {
      const s = metaStrip('X', values, grey);
      expect(s.legend).toHaveLength(n + 1);
      expect(new Set(s.legend.map((l) => l.colour)).size).toBe(n + 1);
      expect(s.legend[n].label).toBe(`${12 - n} other values`);
      expect(s.legend.slice(0, n).map((l) => l.label)).toContain('v11');
      expect(s.legend.reduce((a, l) => a + l.count, 0)).toBe(values.length);
    }
  });
});

describe('iTOL export', () => {
  const names = ['Gel 1 Lane 2', "Gel 1 (Lane 2)", 'Muñoz|A,b', '???'];
  const D = [
    [0, 0.1, 0.4, 0.8],
    [0.1, 0, 0.4, 0.8],
    [0.4, 0.4, 0, 0.8],
    [0.8, 0.8, 0.8, 0],
  ];

  it('makes simple and different identifiers', () => {
    expect(itolIds(names)).toEqual(['Gel_1_Lane_2', 'Gel_1_Lane_2_2', 'Munoz_A_b', 'lane']);
    const ids = itolIds(['a', 'A', 'a_2', 'a']);
    expect(new Set(ids.map((x) => x.toLowerCase())).size).toBe(4);
  });

  it('writes the tree, the names and the strips with the same identifiers', () => {
    const values = ['Spain', 'Spain', 'a\tb', ''];
    const tree = cluster(D, 'UPGMA');
    const files = itolFiles({ tree, names, support: new Map([[tree.left!.left ? tree.left! : tree.right!, 87.4]]), strips: [{ strip: metaStrip('My field', values), values }] });
    expect(files.map((f) => f.name)).toEqual(['README.txt', 'tree.nwk', 'labels.txt', 'strip_My_field.txt']);
    const [, nwk, labels, strip] = files.map((f) => f.text);
    expect(nwk).toMatch(/\)87:/);
    expect(nwk).not.toMatch(/['"\s]\S/);
    expect(labels).toBe(`LABELS\nSEPARATOR TAB\nDATA\nGel_1_Lane_2\tGel 1 Lane 2\nGel_1_Lane_2_2\tGel 1 (Lane 2)\nMunoz_A_b\tMuñoz|A,b\nlane\t???\n`);
    const lines = strip.trim().split('\n');
    expect(lines.slice(0, 3)).toEqual(['DATASET_COLORSTRIP', 'SEPARATOR TAB', 'DATASET_LABEL\tMy field']);
    const rows = lines.slice(lines.indexOf('DATA') + 1).map((l) => l.split('\t'));
    expect(rows.map((r) => r.length)).toEqual([3, 3, 3]);
    for (const [id] of rows) expect(nwk).toMatch(new RegExp(`[(,]${id}:`));
    const legend = Object.fromEntries(lines.filter((l) => l.startsWith('LEGEND')).map((l) => [l.split('\t')[0], l.split('\t').slice(1)]));
    expect(legend.LEGEND_LABELS).toEqual(['a b', 'Spain']);
    expect(legend.LEGEND_SHAPES).toHaveLength(2);
    expect(legend.LEGEND_COLORS).toHaveLength(2);
  });

  it('packs files that can be read again', async () => {
    const files = [
      { path: 'a.txt', bytes: new TextEncoder().encode('123456789') },
      { path: 'ñ/b.txt', bytes: new Uint8Array(0) },
    ];
    const zip = writeZip(files);
    expect(await readZip(zip)).toEqual(files);
    // Known CRC-32 of "123456789".
    expect(new DataView(zip.buffer).getUint32(14, true)).toBe(0xcbf43926);
  });
});
