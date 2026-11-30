import { describe, expect, it } from 'vitest';
import { groupSelection, isoDate, searchExperiments, searchTerms, type SearchExperiment } from './expsearch';
import {
  clusterColour,
  contrastText,
  DEFAULT_COLOURS,
  normaliseHex,
  PALETTES,
  paletteOf,
  parseColours,
  sameColours,
  setClusterColour,
} from './palette';

const day = (s: string) => new Date(`${s}T12:00:00`).getTime();

const items: SearchExperiment[] = [
  {
    id: 'a',
    name: 'PFGE Salmonella 2024',
    date: day('2024-05-10'),
    text: ['Lab Madrid', 'Spain'],
    lanes: [
      { key: 'a/1', text: ['L1', 'S-101', 'Salmonella', 'enterica'] },
      { key: 'a/2', text: ['L2', 'S-102', 'Salmonella', 'typhimurium'] },
    ],
  },
  {
    id: 'b',
    name: 'RAPD Listeria',
    date: day('2025-02-01'),
    text: ['Lab Paris', 'France'],
    lanes: [
      { key: 'b/1', text: ['L1', 'LM-1', 'Listeria', 'monocytogenes'] },
      { key: 'b/2', text: ['L2', 'LM-2', 'Listeria', 'innocua'] },
    ],
  },
  {
    id: 'c',
    name: 'Gel of salmonella outbreak',
    date: day('2025-06-20'),
    text: [],
    lanes: [{ key: 'c/1', text: ['L1', 'ST19'] }],
  },
];

describe('experiment search', () => {
  it('splits queries into lower-case terms', () => {
    expect(searchTerms('  Salmonella   ENTERICA ')).toEqual(['salmonella', 'enterica']);
    expect(searchTerms('')).toEqual([]);
  });

  it('formats local dates', () => {
    expect(isoDate(day('2025-02-01'))).toBe('2025-02-01');
  });

  it('lists every experiment, most recent first, with an empty query', () => {
    const hits = searchExperiments(items, ' ');
    expect(hits.map((h) => h.item.id)).toEqual(['c', 'b', 'a']);
    expect(hits[0].lanes).toEqual(['c/1']);
  });

  it('ranks name prefixes first, then names containing the query, then other matches', () => {
    const hits = searchExperiments(items, 'salmonella');
    // "a" matches by name (contains), "c" too; a's name does not start with it either: same rank, most recent first.
    expect(hits.map((h) => h.item.id)).toEqual(['c', 'a']);
    expect(searchExperiments(items, 'pfge').map((h) => h.item.id)).toEqual(['a']);
    expect(searchExperiments(items, 'rapd list')[0].item.id).toBe('b');
  });

  it('finds experiments by laboratory, country and date', () => {
    expect(searchExperiments(items, 'paris').map((h) => h.item.id)).toEqual(['b']);
    expect(searchExperiments(items, 'spain').map((h) => h.item.id)).toEqual(['a']);
    expect(searchExperiments(items, '2025').map((h) => h.item.id)).toEqual(['c', 'b']);
    expect(searchExperiments(items, '2025-02').map((h) => h.item.id)).toEqual(['b']);
  });

  it('finds experiments by lane metadata and reports the matching lanes', () => {
    const hits = searchExperiments(items, 'innocua');
    expect(hits.map((h) => h.item.id)).toEqual(['b']);
    expect(hits[0].lanes).toEqual(['b/2']);
    // Terms split between the experiment (laboratory) and the lanes.
    const mixed = searchExperiments(items, 'madrid typhimurium');
    expect(mixed.map((h) => h.item.id)).toEqual(['a']);
    expect(mixed[0].lanes).toEqual(['a/2']);
    // An experiment matching by itself offers every lane.
    expect(searchExperiments(items, 'madrid')[0].lanes).toEqual(['a/1', 'a/2']);
    expect(searchExperiments(items, 'nothing-like-this')).toEqual([]);
  });

  it('scales to hundreds of experiments', () => {
    const many: SearchExperiment[] = Array.from({ length: 800 }, (_, i) => ({
      id: String(i),
      name: `Gel ${i}`,
      date: i,
      text: [`Lab ${i % 7}`],
      lanes: Array.from({ length: 20 }, (_, j) => ({ key: `${i}/${j}`, text: [`L${j}`, `strain ${i}-${j}`] })),
    }));
    const t = performance.now();
    const hits = searchExperiments(many, 'strain 12-3');
    expect(performance.now() - t).toBeLessThan(500);
    expect(hits.map((h) => h.item.id)).toContain('12');
    expect(hits.find((h) => h.item.id === '12')!.lanes).toEqual(['12/3']);
  });

  it('groups the selection by experiment', () => {
    expect(groupSelection(items, new Set(['b/2', 'a/1', 'a/2', 'x/9']))).toEqual([
      { item: items[0], lanes: ['a/1', 'a/2'] },
      { item: items[1], lanes: ['b/2'] },
    ]);
  });
});

describe('dendrogram palettes', () => {
  it('normalises hexadecimal colours', () => {
    expect(normaliseHex('#ABC')).toBe('#aabbcc');
    expect(normaliseHex(' #1F77B4 ')).toBe('#1f77b4');
    expect(normaliseHex('red')).toBeNull();
    expect(normaliseHex(3)).toBeNull();
  });

  it('cycles the cluster colours', () => {
    const n = DEFAULT_COLOURS.clusters.length;
    expect(clusterColour(DEFAULT_COLOURS, 1)).toBe(DEFAULT_COLOURS.clusters[0]);
    expect(clusterColour(DEFAULT_COLOURS, n + 2)).toBe(DEFAULT_COLOURS.clusters[1]);
  });

  it('sets one cluster colour, growing the list past its end', () => {
    const grey = PALETTES.find((p) => p.id === 'greyscale')!.colours;
    const c = setClusterColour(grey, 10, '#ff0000');
    expect(c.clusters).toHaveLength(10);
    expect(c.clusters[8]).toBe(grey.clusters[0]);
    expect(c.clusters[9]).toBe('#ff0000');
    expect(grey.clusters).toHaveLength(8);
    expect(paletteOf(c)).toBeNull();
    expect(paletteOf(grey)).toBe('greyscale');
  });

  it('has distinct presets with valid colours', () => {
    expect(new Set(PALETTES.map((p) => p.id)).size).toBe(PALETTES.length);
    for (const p of PALETTES) {
      for (const v of [p.colours.branch, p.colours.bands, p.colours.values, p.colours.support, p.colours.cutLine, ...p.colours.clusters])
        expect(normaliseHex(v)).toBe(v);
      expect(paletteOf(p.colours)).toBe(p.id);
    }
  });

  it('parses stored colours, falling back to the defaults', () => {
    expect(parseColours(undefined)).toBeUndefined();
    expect(parseColours('blue')).toBeUndefined();
    const c = parseColours({ branch: '#123456', bands: 'nope', clusters: ['#000', 'x', '#ffffff'] })!;
    expect(c.branch).toBe('#123456');
    expect(c.bands).toBe(DEFAULT_COLOURS.bands);
    expect(c.clusters).toEqual(['#000000', '#ffffff']);
    expect(sameColours(parseColours({})!, DEFAULT_COLOURS)).toBe(true);
  });

  it('picks a readable text colour', () => {
    expect(contrastText('#ffffff')).toBe('#000000');
    expect(contrastText('#1c2430')).toBe('#ffffff');
  });
});
