import { describe, expect, it } from 'vitest';
import { parseBackup, type BackupContents } from './backup';
import { importConflicts, resolveImport } from './importplan';

const img = 'data:image/png;base64,AAAA';
const exp = (id: string, name: string, updatedAt: number, patch = {}) => ({ id, name, updatedAt, createdAt: 1, image: img, lanes: [], ...patch });
const backup = (b: object): BackupContents => parseBackup({ format: 'gelj-web', version: 1, ...b });
const cmp = (id: string, laneRefs: string[]) => ({ id, name: id, createdAt: 1, laneRefs, similarity: 'Dice', linkage: 'UPGMA' });

describe('importing over existing records', () => {
  const stored = backup({ experiments: [exp('a', 'New work', 20), exp('b', 'Same', 5)], labs: [{ id: 'l', name: 'Mine' }] });
  const incoming = backup({
    experiments: [exp('a', 'Old work', 10, { labId: 'l' }), exp('b', 'Same', 9), exp('c', 'Recovered', 3)],
    labs: [{ id: 'l', name: 'Theirs' }],
    comparisons: [cmp('k', ['a/1', 'c/2'])],
    library: [{ id: 'a/1', type: 'ST1', createdAt: 1 }],
  });

  it('reports only records whose contents differ, and which version is older', () => {
    expect(importConflicts(incoming, stored).map((c) => [c.kind, c.id, c.age])).toEqual([
      ['experiments', 'a', 'older'],
      ['labs', 'l', null],
    ]);
  });

  it('keeps both versions without touching the stored one, and links the copies to each other', () => {
    const w = resolveImport(incoming, stored, 'both');
    expect(w.experiments.map((e) => e.name)).toEqual(['Old work (imported)', 'Recovered']);
    const copy = w.experiments[0];
    expect(copy.id).not.toBe('a');
    expect(copy.labId).toBe(w.labs[0].id);
    expect(w.labs[0].id).not.toBe('l');
    expect(w.comparisons[0].laneRefs).toEqual([`${copy.id}/1`, 'c/2']);
  });

  it('can keep the stored versions or replace them', () => {
    expect(resolveImport(incoming, stored, 'keep').experiments.map((e) => e.id)).toEqual(['c']);
    expect(resolveImport(incoming, stored, 'replace')).toEqual(incoming);
  });
});
