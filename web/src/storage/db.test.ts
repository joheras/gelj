import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { openDB } from 'idb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hashRecord } from '../drive/sync';
import type { Experiment, Lane } from '../core/types';

const png = (s: string) => `data:image/png;base64,${s}`;
const lane = (id: string) => ({ id, name: id, isReference: false, rect: { x: 0, y: 0, w: 1, h: 1 }, threshold: 1, bands: [], meta: { strain: '', genus: '', species: '', country: '', mlst: '', comments: '' } }) as unknown as Lane;

function exp(id: string, patch: Partial<Experiment> = {}): Experiment {
  return {
    id,
    name: `Gel ${id}`,
    comments: '',
    createdAt: 1,
    updatedAt: 10,
    status: 'complete',
    step: 1,
    originalImage: png(`${id}orig`),
    image: png(`${id}proc`),
    width: 10,
    height: 10,
    darkBackground: true,
    markerId: 'm',
    referenceMw: [],
    lanes: [lane('a'), lane('b')],
    normalised: ['a', 'b'].map((l) => ({ laneId: l, width: 1, height: 2, image: png(id + l), profile: [1, 2], positions: [1], mw: [100] })),
    bandColour: '#2f7dff',
    labId: 'lab1',
    // A field of a newer version must survive.
    ...({ future: { x: 1 } } as object),
    ...patch,
  };
}

/** A database as version 3 of the app left it, with the images inside the experiments. */
async function oldDatabase(experiments: Experiment[]) {
  const d = await openDB('gelj', 3, {
    upgrade(u) {
      for (const s of ['experiments', 'markers', 'comparisons', 'labs', 'library']) u.createObjectStore(s, { keyPath: 'id' });
    },
  });
  for (const e of experiments) await d.put('experiments', e);
  await d.put('labs', { id: 'lab1', name: 'Lab', city: '', country: '' });
  d.close();
}

/** Raw contents, to check how they are stored. */
async function raw(store: string): Promise<Record<string, unknown>[]> {
  const d = await openDB('gelj');
  const all = await d.getAll(store);
  d.close();
  return all;
}

let db: typeof import('./db');
beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  vi.resetModules();
  db = await import('./db');
});

describe('experiments in the database', () => {
  it('splits the experiments of older versions without changing them', async () => {
    const old = [exp('1'), exp('2', { updatedAt: 20 })];
    await oldDatabase(old);
    // Readable before they are split…
    const list = await db.listExperiments();
    expect(list.map((e) => e.id)).toEqual(['2', '1']);
    expect(JSON.stringify(list)).not.toContain('data:image');
    await db.splitOld();
    // …and identical afterwards, also for the Drive sync.
    expect(JSON.stringify(await raw('experiments'))).not.toContain('data:image');
    for (const e of old) expect(await db.getExperiment(e.id)).toEqual(e);
    const hashes = await db.syncStore.hashes('experiments', hashRecord);
    for (const e of old) expect(hashes.get(e.id)).toBe(await hashRecord(e));
    expect(await db.listExperiments()).toEqual(list);
  });

  it('works with an experiment that could not be split', async () => {
    const e = exp('1');
    await oldDatabase([e]);
    expect(await db.getExperiment('1')).toEqual(e);
    expect((await db.getStrips('1')).get('b')).toBe(png('1b'));
    expect(await db.getGelImage('1')).toBe(e.image);
    expect((await db.syncStore.hashes('experiments', hashRecord)).get('1')).toBe(await hashRecord(e));
    expect((await db.exportBackup()).experiments).toEqual([e]);
    await db.deleteLab('lab1');
    await db.splitOld();
    expect(await db.getExperiment('1')).toEqual({ ...e, labId: null });
  });

  it('saves, copies on conflict and deletes every part', async () => {
    await db.saveExperiment(exp('1'));
    const stored = (await db.getExperiment('1'))!;
    expect(stored).toEqual({ ...exp('1'), updatedAt: stored.updatedAt });
    const copy = await db.saveExperiment(exp('1', { image: png('mine') }), 5);
    expect(copy.copied).toBe(true);
    expect((await db.getExperiment(copy.id))!.image).toBe(png('mine'));
    expect((await db.getExperiment('1'))!.image).toBe(png('1proc'));
    await db.deleteExperiment('1');
    await db.deleteExperiment(copy.id);
    for (const s of ['experiments', 'gels', 'strips', 'thumbs', 'revs']) expect(await raw(s)).toEqual([]);
  });

  it('reads the images for the hash only once per version', async () => {
    await db.syncStore.put('experiments', [exp('1'), exp('2')]);
    const hash = vi.fn(hashRecord);
    const first = await db.syncStore.hashes('experiments', hash);
    expect(await db.syncStore.hashes('experiments', hash)).toEqual(first);
    expect(hash).toHaveBeenCalledTimes(2);
    await db.syncStore.put('experiments', [exp('2', { image: png('new') })]);
    const next = await db.syncStore.hashes('experiments', hash);
    expect(hash).toHaveBeenCalledTimes(3);
    expect(next.get('1')).toBe(first.get('1'));
    expect(next.get('2')).toBe(await hashRecord(exp('2', { image: png('new') })));
    // Taking the laboratory away also changes the record.
    await db.deleteLab('lab1');
    expect((await db.syncStore.hashes('experiments', hash)).get('1')).toBe(await hashRecord(exp('1', { labId: null })));
  });

  it('keeps a thumbnail until the experiment changes', async () => {
    await db.syncStore.put('experiments', [exp('1')]);
    const { rev } = await db.getThumb('1');
    await db.saveThumb('1', rev, 'small');
    expect((await db.getThumb('1')).url).toBe('small');
    await db.syncStore.put('experiments', [exp('1', { image: png('new') })]);
    expect((await db.getThumb('1')).url).toBeUndefined();
    await db.saveThumb('1', rev, 'late');
    expect((await db.getThumb('1')).url).toBeUndefined();
  });

  it('changes several experiments at once, all or none', async () => {
    await db.syncStore.put('experiments', [exp('1'), exp('2')]);
    const rename = (e: Experiment) => (e.id === '1' ? { ...e, name: 'New' } : e);
    await expect(db.updateExperiments(['1', 'missing'], rename)).rejects.toThrow(/deleted/);
    expect(await db.getExperiment('1')).toEqual(exp('1'));
    await db.updateExperiments(['1', '2'], rename);
    const one = (await db.getExperiment('1'))!;
    expect(one.updatedAt).toBeGreaterThan(10);
    expect(one).toEqual({ ...exp('1'), name: 'New', updatedAt: one.updatedAt });
    expect(await db.getExperiment('2')).toEqual(exp('2'));
  });

  it('exports and imports whole experiments', async () => {
    await db.syncStore.put('experiments', [exp('1'), exp('2')]);
    const one = await db.exportBackup(['2']);
    expect(one.experiments).toEqual([exp('2')]);
    const files = await db.exportBackupFiles(100);
    expect(files.length).toBe(2);
    expect(await db.backupConflicts(JSON.parse(JSON.stringify(one)))).toEqual([]);
    await db.deleteExperiment('1');
    for (const f of files) await db.importBackup(JSON.parse(await f.text()));
    expect(await db.getExperiment('1')).toEqual(exp('1'));
  });
});
