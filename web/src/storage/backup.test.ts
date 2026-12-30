import { describe, expect, it } from 'vitest';
import { parseBackup } from './backup';

const img = 'data:image/png;base64,AAAA';

describe('backup import', () => {
  it('rejects files that are not GelJ Web exports', () => {
    expect(() => parseBackup(null)).toThrow(/not a GelJ Web export/);
    expect(() => parseBackup({ format: 'other' })).toThrow(/not a GelJ Web export/);
  });

  it('names the malformed record instead of failing later', () => {
    expect(() => parseBackup({ format: 'gelj-web', experiments: [{ id: 'a', image: img, lanes: {} }] })).toThrow(/experiments record #1/);
    expect(() =>
      parseBackup({ format: 'gelj-web', experiments: [{ id: 'a', image: img, lanes: [{ id: 'l', rect: { x: 0 } }] }] }),
    ).toThrow(/rectangle/);
    expect(() => parseBackup({ format: 'gelj-web', markers: [{ id: 'm', mw: [1, 2], refPositions: [1] }] })).toThrow(/markers record #1/);
    expect(() => parseBackup({ format: 'gelj-web', experiments: 'x' })).toThrow(/not a list/);
  });

  it('fills in fields missing from older backups', () => {
    const b = parseBackup({
      format: 'gelj-web',
      version: 1,
      experiments: [
        {
          id: 'e',
          name: 'Gel',
          image: img,
          status: 'complete',
          lanes: [{ id: 'l1', rect: { x: 1, y: 2, w: 3, h: 4 }, bands: [9, 3] }],
          normalised: [{ laneId: 'l1', image: img, positions: [3, 9], mw: [500, null] }],
        },
      ],
    });
    const e = b.experiments[0];
    expect(e.labId).toBeNull();
    expect(e.originalImage).toBe(img);
    expect(e.lanes[0].bands).toEqual([3, 9]);
    expect(e.lanes[0].meta.strain).toBe('');
    expect(e.normalised[0].mw[1]).toBeNaN();
    expect(b.labs).toEqual([]);
    expect(b.comparisons).toEqual([]);
    expect(b.library).toEqual([]);
  });

  it('reads the reference library and rejects entries without a lane or a type', () => {
    const b = parseBackup({ format: 'gelj-web', library: [{ id: 'e/l1', type: ' ST1 ', createdAt: 5 }] });
    expect(b.library).toEqual([{ id: 'e/l1', type: 'ST1', comments: '', createdAt: 5 }]);
    expect(() => parseBackup({ format: 'gelj-web', library: [{ id: 'e', type: 'A' }] })).toThrow(/library record #1/);
    expect(() => parseBackup({ format: 'gelj-web', library: [{ id: 'e/l', type: '' }] })).toThrow(/no type/);
  });

  it('marks complete experiments without normalised lanes as drafts and drops built-in markers', () => {
    const b = parseBackup({
      format: 'gelj-web',
      experiments: [{ id: 'e', image: img, status: 'complete', lanes: [] }],
      markers: [{ id: 'm', builtin: true, mw: [2, 1], refPositions: [1, 2], refWidth: 1, refHeight: 1 }],
    });
    expect(b.experiments[0].status).toBe('draft');
    expect(b.markers).toEqual([]);
  });

  it('keeps the provenance of experiments imported from band tables', () => {
    const e = { id: 'e', image: img, status: 'complete', lanes: [], normalised: [{ laneId: 'l', image: img, positions: [], mw: [] }] };
    const b = parseBackup({
      format: 'gelj-web',
      experiments: [{ ...e, bandTable: { file: 't.csv', layout: 'matrix', values: 'position' } }, e, { ...e, bandTable: { layout: 'odd' } }],
    });
    expect(b.experiments[0].bandTable).toEqual({ file: 't.csv', layout: 'matrix', values: 'position' });
    expect(b.experiments[1].bandTable).toBeUndefined();
    expect(b.experiments[2].bandTable).toEqual({ file: '', layout: 'long', values: 'mw' });
  });

  it('keeps the recorded preprocessing operations and leaves them unknown in older backups', () => {
    const b = parseBackup({
      format: 'gelj-web',
      experiments: [
        { id: 'a', image: img, lanes: [], preprocessing: [{ op: 'gamma', params: { gamma: 0.8, bad: {} } }, { op: 'invert' }, 'junk'] },
        { id: 'b', image: img, lanes: [] },
      ],
    });
    expect(b.experiments[0].preprocessing).toEqual([{ op: 'gamma', params: { gamma: 0.8 } }, { op: 'invert', params: {} }]);
    expect(b.experiments[1].preprocessing).toBeUndefined();
  });

  it('keeps the dendrogram colours of comparisons and leaves them out in older backups', () => {
    const c = { id: 'c', laneRefs: ['e/1', 'e/2'], similarity: 'Dice', linkage: 'UPGMA' };
    const b = parseBackup({
      format: 'gelj-web',
      comparisons: [c, { ...c, id: 'd', colours: { branch: '#112233', clusters: ['#abc', 'bad'] } }, { ...c, id: 'x', colours: 'red' }],
    });
    expect(b.comparisons[0].colours).toBeUndefined();
    expect(b.comparisons[1].colours?.branch).toBe('#112233');
    expect(b.comparisons[1].colours?.clusters).toEqual(['#aabbcc']);
    expect(b.comparisons[2].colours).toBeUndefined();
  });

  it('keeps user-defined lane fields and their values, and leaves them absent in older backups', () => {
    const b = parseBackup({
      format: 'gelj-web',
      experiments: [
        {
          id: 'a',
          image: img,
          laneFields: ['Source', 'source', 7, 'Date'],
          lanes: [
            { id: 'l1', rect: { x: 0, y: 0, w: 1, h: 1 }, bands: [3, 7], uncertain: [7], extra: { Source: 'Blood', Date: 2021, Junk: [] } },
            { id: 'l2', rect: { x: 0, y: 0, w: 1, h: 1 }, extra: 'bad' },
          ],
        },
        { id: 'b', image: img, lanes: [{ id: 'l', rect: { x: 0, y: 0, w: 1, h: 1 } }] },
      ],
      comparisons: [{ id: 'c', laneRefs: [], similarity: 'Dice', linkage: 'UPGMA', fields: ['lane', 'extra:Source'] }],
    });
    const [a, old] = b.experiments;
    expect(a.laneFields).toEqual(['Source', 'Date']);
    expect(a.lanes[0].extra).toEqual({ Source: 'Blood', Date: '2021' });
    expect(a.lanes[1].extra).toBeUndefined();
    expect(a.lanes[0].uncertain).toEqual([7]);
    expect('uncertain' in a.lanes[1]).toBe(false);
    expect(old.laneFields).toBeUndefined();
    expect('extra' in old.lanes[0]).toBe(false);
    expect(b.comparisons[0].fields).toEqual(['lane', 'extra:Source']);
  });

  it('keeps the cut-off of comparisons', () => {
    const c = { id: 'c', laneRefs: [], similarity: 'Dice', linkage: 'UPGMA' };
    const b = parseBackup({ format: 'gelj-web', comparisons: [{ ...c, cutoff: 85 }, { ...c, cutoff: null }, c] });
    expect(b.comparisons.map((x) => x.cutoff)).toEqual([85, null, undefined]);
  });

  it('keeps the colour strips of a comparison', () => {
    const c = { id: 'c', laneRefs: [], similarity: 'Dice', linkage: 'UPGMA' };
    const b = parseBackup({ format: 'gelj-web', comparisons: [['country', 'extra:Ward', 3], [3], 'bad', undefined].map((strips) => ({ ...c, strips })) });
    expect(b.comparisons.map((x) => x.strips)).toEqual([['country', 'extra:Ward'], undefined, undefined, undefined]);
  });

  it('keeps the panel of a comparison', () => {
    const c = { id: 'c', laneRefs: [], similarity: 'Dice', linkage: 'UPGMA' };
    const b = parseBackup({ format: 'gelj-web', comparisons: [['extra:Ampicillin', 3], 'bad', undefined].map((panel) => ({ ...c, panel })) });
    expect(b.comparisons.map((x) => x.panel)).toEqual([['extra:Ampicillin'], undefined, undefined]);
  });

  it('keeps the field that identifies the isolates of a comparison', () => {
    const c = { id: 'c', laneRefs: [], similarity: 'Dice', linkage: 'UPGMA' };
    const b = parseBackup({ format: 'gelj-web', comparisons: ['strain', 'extra:Isolate', 'bad', 3].map((isolateField) => ({ ...c, isolateField })) });
    expect(b.comparisons.map((x) => x.isolateField)).toEqual(['strain', 'extra:Isolate', undefined, undefined]);
  });

  it('keeps the fields added by newer versions, but not known fields with invalid values', () => {
    const lane = { id: 'l', rect: { x: 0, y: 0, w: 1, h: 1 }, future: { a: 1 }, extra: 'bad' };
    const b = parseBackup({
      format: 'gelj-web',
      experiments: [{ id: 'e', image: img, lanes: [lane], future: [1, 2], fitMethod: 'bad' }],
      comparisons: [{ id: 'c', laneRefs: [], similarity: 'Dice', linkage: 'UPGMA', future: 'x', toleranceMode: 'odd' }],
      labs: [{ id: 'a', name: 'Lab', future: 1 }],
    });
    expect(b.experiments[0]).toMatchObject({ future: [1, 2], lanes: [{ future: { a: 1 } }] });
    expect('fitMethod' in b.experiments[0] || 'extra' in b.experiments[0].lanes[0]).toBe(false);
    expect(b.comparisons[0]).toMatchObject({ future: 'x' });
    expect('toleranceMode' in b.comparisons[0]).toBe(false);
    expect(b.labs[0]).toMatchObject({ future: 1 });
  });

  it('rejects images stored elsewhere and backups of newer versions', () => {
    const e = { id: 'e', image: img, lanes: [] };
    const remote = 'https://example.org/x.png';
    expect(() => parseBackup({ format: 'gelj-web', experiments: [{ ...e, originalImage: remote }] })).toThrow(/original image/);
    expect(() => parseBackup({ format: 'gelj-web', experiments: [{ ...e, normalised: [{ laneId: 'l', image: remote, positions: [], mw: [] }] }] })).toThrow(/incomplete/);
    expect(() => parseBackup({ format: 'gelj-web', version: 2 })).toThrow(/newer version/);
  });
});
