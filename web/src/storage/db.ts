// Local persistence in IndexedDB. Everything stays in the user's browser.
//
// An experiment is kept in several stores, always written together in one transaction: its data without images
// (`experiments`), the gel images (`gels`) and the images of its normalised lanes (`strips`). Lists and comparisons
// only read the first one. Until version 4 the images were inside the experiment: those records are split one by one
// after opening the database (see `splitOld`), and can be read in both forms meanwhile.
import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction } from 'idb';
import { BUILTIN_MARKERS } from '../core/markers';
import type { LibraryEntry } from '../core/identify';
import type { Comparison, Experiment, ExperimentInfo, Lab, Marker } from '../core/types';
import { uid } from '../core/uid';
import { parseBackup, type BackupContents } from './backup';
import { importConflicts, resolveImport, type ConflictPolicy, type ImportConflict } from './importplan';

interface GelJDB extends DBSchema {
  /** `Experiment`: saved by a version before 4 and not split yet. */
  experiments: { key: string; value: ExperimentInfo | Experiment };
  gels: { key: string; value: { id: string; originalImage: string; image: string } };
  /** Images of the normalised lanes, in the order of `normalised`. */
  strips: { key: string; value: { id: string; images: string[] } };
  /** Small pictures for the list, made from the gel image when they are needed. */
  thumbs: { key: string; value: { id: string; url: string } };
  /** Changes with every write of the experiment, so that its hash (for the Drive sync) is computed once per version. */
  revs: { key: string; value: { id: string; rev: string; hash?: string } };
  markers: { key: string; value: Marker };
  comparisons: { key: string; value: Comparison };
  labs: { key: string; value: Lab };
  library: { key: string; value: LibraryEntry };
}

let dbPromise: Promise<IDBPDatabase<GelJDB>> | null = null;

function db() {
  if (!dbPromise) {
    dbPromise = openDB<GelJDB>('gelj', 4, {
      upgrade(d, oldVersion) {
        if (oldVersion < 1) {
          d.createObjectStore('experiments', { keyPath: 'id' });
          d.createObjectStore('markers', { keyPath: 'id' });
          d.createObjectStore('comparisons', { keyPath: 'id' });
        }
        if (oldVersion < 2) d.createObjectStore('labs', { keyPath: 'id' });
        if (oldVersion < 3) d.createObjectStore('library', { keyPath: 'id' });
        if (oldVersion < 4) for (const name of ['gels', 'strips', 'thumbs', 'revs'] as const) d.createObjectStore(name, { keyPath: 'id' });
      },
      // Another tab (or an older copy of the app) wants to upgrade the database: release it.
      blocking(_current, _next, event) {
        (event.target as IDBDatabase).close();
        dbPromise = null;
      },
    });
  }
  return dbPromise;
}

const listeners = new Set<() => void>();
/** Tells the other tabs of the app that the database changed, so that they do not work on old data. */
const channel = typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('gelj-db') : null;
if (channel) channel.onmessage = () => listeners.forEach((fn) => fn());

/** Subscribe to any change in the database. */
export function onChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function changed() {
  listeners.forEach((fn) => fn());
  channel?.postMessage('changed');
}

const ALL = ['experiments', 'gels', 'strips', 'thumbs', 'revs', 'markers', 'comparisons', 'labs', 'library'] as const;
type Tx<Mode extends IDBTransactionMode> = IDBPTransaction<GelJDB, typeof ALL, Mode>;

const isWhole = (e: ExperimentInfo | Experiment): e is Experiment => 'image' in e;

function withoutImages(e: Experiment): ExperimentInfo {
  const { originalImage: _o, image: _i, normalised, ...rest } = e;
  void _o;
  void _i;
  return {
    ...rest,
    normalised: normalised.map(({ image: _n, ...n }) => {
      void _n;
      return n;
    }),
  };
}

async function putExperiment(tx: Tx<'readwrite'>, e: Experiment): Promise<void> {
  await tx.objectStore('experiments').put(withoutImages(e));
  await tx.objectStore('gels').put({ id: e.id, originalImage: e.originalImage, image: e.image });
  await tx.objectStore('strips').put({ id: e.id, images: e.normalised.map((n) => n.image) });
  await tx.objectStore('thumbs').delete(e.id);
  await tx.objectStore('revs').put({ id: e.id, rev: uid() });
}

/** The whole experiment, as it was saved. */
async function readExperiment(tx: Tx<IDBTransactionMode>, id: string): Promise<Experiment | undefined> {
  const e = await tx.objectStore('experiments').get(id);
  if (!e || isWhole(e)) return e;
  const gel = await tx.objectStore('gels').get(id);
  const strips = await tx.objectStore('strips').get(id);
  if (!gel || strips?.images.length !== e.normalised.length) throw new Error(`the images of "${e.name}" are missing in this browser`);
  return { ...e, originalImage: gel.originalImage, image: gel.image, normalised: e.normalised.map((n, i) => ({ ...n, image: strips.images[i] })) };
}

async function removeExperiment(tx: Tx<'readwrite'>, id: string): Promise<void> {
  for (const store of ['experiments', 'gels', 'strips', 'thumbs', 'revs'] as const) await tx.objectStore(store).delete(id);
}

/** Splits an experiment saved by a version before 4. Its contents do not change. */
async function split(id: string): Promise<void> {
  const tx = (await db()).transaction(ALL, 'readwrite');
  const e = await tx.objectStore('experiments').get(id);
  if (e && isWhole(e)) await putExperiment(tx, e);
  await tx.done;
}

let splitting: Promise<void> | null = null;

/** Splits the old experiments that remain, each in its own transaction: it can stop at any point and go on another day. */
export function splitOld(): Promise<void> {
  splitting ??= (async () => {
    const d = await db();
    const done = new Set(await d.getAllKeys('revs'));
    for (const id of await d.getAllKeys('experiments')) if (!done.has(id)) await split(id);
  })().finally(() => (splitting = null));
  return splitting;
}

/** Every experiment, without its images. */
export async function listExperiments(): Promise<ExperimentInfo[]> {
  const all = (await (await db()).getAll('experiments')).map((e) => (isWhole(e) ? withoutImages(e) : e));
  // If there is no space to split them they stay as they were, and are still readable.
  void splitOld().catch((e) => console.warn('The images could not be stored separately:', e));
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

/** An experiment with its images. */
export async function getExperiment(id: string): Promise<Experiment | undefined> {
  return readExperiment((await db()).transaction(ALL), id);
}

/** Images of the normalised lanes of an experiment, by lane id. */
export async function getStrips(id: string): Promise<Map<string, string>> {
  const tx = (await db()).transaction(['experiments', 'strips']);
  const e = await tx.objectStore('experiments').get(id);
  if (!e) return new Map();
  if (isWhole(e)) return new Map(e.normalised.map((n) => [n.laneId, n.image]));
  const images = (await tx.objectStore('strips').get(id))?.images ?? [];
  return new Map(e.normalised.flatMap((n, i) => (images[i] ? [[n.laneId, images[i]]] : [])));
}

/** The processed gel image of an experiment. */
export async function getGelImage(id: string): Promise<string | undefined> {
  const d = await db();
  const gel = await d.get('gels', id);
  if (gel) return gel.image;
  const e = await d.get('experiments', id);
  return e && isWhole(e) ? e.image : undefined;
}

/** The small picture of an experiment, if it was made, and the version of the experiment it is for. */
export async function getThumb(id: string): Promise<{ url?: string; rev?: string }> {
  const tx = (await db()).transaction(['thumbs', 'revs']);
  const [thumb, rev] = await Promise.all([tx.objectStore('thumbs').get(id), tx.objectStore('revs').get(id)]);
  return { url: thumb?.url, rev: rev?.rev };
}

/** Keeps a small picture, unless the experiment was saved again meanwhile. */
export async function saveThumb(id: string, rev: string | undefined, url: string): Promise<void> {
  const tx = (await db()).transaction(['thumbs', 'revs'], 'readwrite');
  if (rev && (await tx.objectStore('revs').get(id))?.rev === rev) await tx.objectStore('thumbs').put({ id, url });
  await tx.done;
}

/**
 * Saves an experiment. `base` is the `updatedAt` of the version that was opened for editing: if the stored one
 * is no longer that version (saved in another tab, or downloaded from Drive) it is left alone and the edited
 * version is saved as a separate copy. Returns the id it was saved under.
 */
export async function saveExperiment(e: Experiment, base?: number | null): Promise<{ id: string; copied: boolean }> {
  const tx = (await db()).transaction(ALL, 'readwrite');
  const stored = await tx.objectStore('experiments').get(e.id);
  const copied = base !== undefined && !!stored && stored.updatedAt !== base;
  const id = copied ? uid() : e.id;
  await putExperiment(tx, { ...e, id, ...(copied ? { name: `${e.name} (edited copy)` } : {}), updatedAt: Math.max(Date.now(), (stored?.updatedAt ?? 0) + 1) });
  await tx.done;
  changed();
  return { id, copied };
}

/**
 * Changes stored experiments, all of them or none, starting from what is stored now. Those for which `change` returns
 * the same object are not saved again.
 */
export async function updateExperiments(ids: string[], change: (e: Experiment) => Experiment): Promise<void> {
  const tx = (await db()).transaction(ALL, 'readwrite');
  try {
    for (const id of ids) {
      const stored = await readExperiment(tx, id);
      if (!stored) throw new Error('an experiment was deleted meanwhile');
      const e = change(stored);
      if (e !== stored) await putExperiment(tx, { ...e, id, updatedAt: Math.max(Date.now(), stored.updatedAt + 1) });
    }
  } catch (e) {
    tx.done.catch(() => {});
    try {
      tx.abort();
    } catch {
      // It was aborted already.
    }
    throw e;
  }
  await tx.done;
  changed();
}

/** Explains why something could not be saved, in particular a full disk. */
export function storageErrorMessage(e: unknown): string {
  const err = e as Error;
  if (err?.name === 'QuotaExceededError') return 'There is no space left for GelJ Web in this browser. Export and delete old experiments, or free disk space, and try again.';
  if (err?.name === 'VersionError') return 'GelJ Web was updated in another tab. Export a copy of your work and reload the page.';
  return `It could not be saved in this browser: ${err?.message || String(e)}`;
}

export async function deleteExperiment(id: string): Promise<void> {
  const tx = (await db()).transaction(ALL, 'readwrite');
  await removeExperiment(tx, id);
  await tx.done;
  changed();
}

export async function listMarkers(): Promise<Marker[]> {
  const custom = await (await db()).getAll('markers');
  return [...BUILTIN_MARKERS, ...custom.sort((a, b) => a.name.localeCompare(b.name))];
}

export async function saveMarker(m: Marker): Promise<void> {
  if (m.builtin) return;
  await (await db()).put('markers', m);
  changed();
}

export async function deleteMarker(id: string): Promise<void> {
  await (await db()).delete('markers', id);
  changed();
}

export async function listComparisons(): Promise<Comparison[]> {
  const all = await (await db()).getAll('comparisons');
  return all.sort((a, b) => b.createdAt - a.createdAt);
}

export async function saveComparison(c: Comparison): Promise<void> {
  await (await db()).put('comparisons', c);
  changed();
}

export async function deleteComparison(id: string): Promise<void> {
  await (await db()).delete('comparisons', id);
  changed();
}

export async function listLabs(): Promise<Lab[]> {
  const all = await (await db()).getAll('labs');
  return all.sort((a, b) => a.name.localeCompare(b.name));
}

export async function saveLab(lab: Lab): Promise<void> {
  await (await db()).put('labs', lab);
  changed();
}

/** Reference library, sorted by type name. Entries whose lane no longer exists are kept (and shown as missing). */
export async function listLibrary(): Promise<LibraryEntry[]> {
  const all = await (await db()).getAll('library');
  return all.sort((a, b) => a.type.localeCompare(b.type) || a.createdAt - b.createdAt);
}

export async function saveLibraryEntries(entries: LibraryEntry[]): Promise<void> {
  const tx = (await db()).transaction('library', 'readwrite');
  for (const e of entries) await tx.store.put(e);
  await tx.done;
  changed();
}

export async function deleteLibraryEntries(ids: string[]): Promise<void> {
  const tx = (await db()).transaction('library', 'readwrite');
  for (const id of ids) await tx.store.delete(id);
  await tx.done;
  changed();
}

/** Deletes a lab and detaches it from the experiments that used it. */
export async function deleteLab(id: string): Promise<void> {
  const d = await db();
  const tx = d.transaction(['labs', 'experiments', 'revs'], 'readwrite');
  await tx.objectStore('labs').delete(id);
  for (const e of await tx.objectStore('experiments').getAll()) {
    if (e.labId !== id) continue;
    await tx.objectStore('experiments').put({ ...e, labId: null });
    // An experiment that is not split yet has no revision.
    if (!isWhole(e)) await tx.objectStore('revs').put({ id: e.id, rev: uid() });
  }
  await tx.done;
  if (getDefaultLabId() === id) setDefaultLabId(null);
  changed();
}

const DEFAULT_LAB_KEY = 'gelj.defaultLab';

/** The user's own lab, preselected for new experiments (stored per browser). */
export function getDefaultLabId(): string | null {
  try {
    return localStorage.getItem(DEFAULT_LAB_KEY);
  } catch {
    return null;
  }
}

export function setDefaultLabId(id: string | null): void {
  try {
    if (id) localStorage.setItem(DEFAULT_LAB_KEY, id);
    else localStorage.removeItem(DEFAULT_LAB_KEY);
  } catch {
    // Storage unavailable (private mode): the default lab is just not remembered.
  }
  changed();
}

/** Portable backup of the whole local database. */
export interface Backup {
  format: 'gelj-web';
  version: 1;
  exportedAt: string;
  experiments: Experiment[];
  markers: Marker[];
  comparisons: Comparison[];
  labs?: Lab[];
  library?: LibraryEntry[];
}

export async function exportBackup(experimentIds?: string[]): Promise<Backup> {
  const d = await db();
  const experiments: Experiment[] = [];
  for (const id of await d.getAllKeys('experiments')) {
    const e = !experimentIds || experimentIds.includes(id) ? await getExperiment(id) : undefined;
    if (e) experiments.push(e);
  }
  const usedMarkers = new Set(experiments.map((e) => e.markerId));
  let markers = await d.getAll('markers');
  if (experimentIds) markers = markers.filter((m) => usedMarkers.has(m.id));
  const comparisons = experimentIds ? [] : await d.getAll('comparisons');
  const usedLabs = new Set(experiments.map((e) => e.labId));
  let labs = await d.getAll('labs');
  if (experimentIds) labs = labs.filter((l) => usedLabs.has(l.id));
  const exported = new Set(experiments.map((e) => e.id));
  const library = (await d.getAll('library')).filter((r) => !experimentIds || exported.has(r.id.split('/')[0]));
  return { format: 'gelj-web', version: 1, exportedAt: new Date().toISOString(), experiments, markers, comparisons, labs, library };
}

/** Characters per backup file: well below the longest string browsers can read back (about 500 million). */
const BACKUP_PART_SIZE = 200_000_000;

/**
 * The whole database as one or more JSON files, each a complete backup that can be imported on its own. Built
 * record by record, because a single string with every image can exceed what the browser allows.
 */
export async function exportBackupFiles(partSize = BACKUP_PART_SIZE): Promise<Blob[]> {
  const d = await db();
  const [markers, comparisons, labs, library, ids] = await Promise.all([
    d.getAll('markers'),
    d.getAll('comparisons'),
    d.getAll('labs'),
    d.getAll('library'),
    d.getAllKeys('experiments'),
  ]);
  const { experiments: _none, ...rest }: Backup = { format: 'gelj-web', version: 1, exportedAt: new Date().toISOString(), experiments: [], markers, comparisons, labs, library };
  void _none;
  // Every file carries the markers, laboratories, etc., so that they can be imported in any order.
  const head = JSON.stringify(rest).slice(0, -1);
  const files: Blob[] = [];
  let parts: BlobPart[] = [];
  let size = 0;
  const close = () => {
    files.push(new Blob([`${head},"experiments":[`, ...parts, ']}'], { type: 'application/json' }));
    parts = [];
    size = 0;
  };
  for (const id of ids) {
    const e = await getExperiment(id);
    if (!e) continue;
    const json = JSON.stringify(e);
    if (parts.length && size + json.length > partSize) close();
    parts.push(new Blob([parts.length ? ',' : '', json]));
    size += json.length;
  }
  if (parts.length || files.length === 0) close();
  return files;
}

export interface ImportCounts {
  experiments: number;
  markers: number;
  comparisons: number;
  labs: number;
  library: number;
}

const STORES = ['experiments', 'markers', 'comparisons', 'labs', 'library'] as const;

/** The records of a backup that exist in this browser with different contents. */
export async function backupConflicts(data: unknown): Promise<ImportConflict[]> {
  const b = parseBackup(data);
  const tx = (await db()).transaction(ALL);
  return importConflicts(b, await storedVersions(b, (store, id) => readRecord(tx, store, id)));
}

function readRecord(tx: Tx<IDBTransactionMode>, store: StoreName, id: string): Promise<StoredRecord | undefined> {
  return store === 'experiments' ? readExperiment(tx, id) : tx.objectStore(store).get(id);
}

/** The stored versions of the records of a backup. */
async function storedVersions(b: BackupContents, get: (store: StoreName, id: string) => Promise<unknown>): Promise<BackupContents> {
  const out: BackupContents = { experiments: [], markers: [], comparisons: [], labs: [], library: [] };
  for (const store of STORES)
    for (const r of b[store]) {
      const mine = await get(store, r.id);
      if (mine) (out[store] as unknown[]).push(mine);
    }
  return out;
}

/** Imports a backup in one transaction; `policy` decides what happens to records that differ from the stored ones. */
export async function importBackup(data: unknown, policy: ConflictPolicy = 'both'): Promise<ImportCounts> {
  const b = parseBackup(data);
  const tx = (await db()).transaction(ALL, 'readwrite');
  const w = resolveImport(b, await storedVersions(b, (store, id) => readRecord(tx, store, id)), policy);
  for (const e of w.experiments) await putExperiment(tx, e);
  for (const m of w.markers) await tx.objectStore('markers').put(m);
  for (const c of w.comparisons) await tx.objectStore('comparisons').put(c);
  for (const l of w.labs) await tx.objectStore('labs').put(l);
  for (const r of w.library) await tx.objectStore('library').put(r);
  await tx.done;
  changed();
  return {
    experiments: w.experiments.length,
    markers: w.markers.length,
    comparisons: w.comparisons.length,
    labs: w.labs.length,
    library: w.library.length,
  };
}

type StoreName = (typeof STORES)[number];
type StoredRecord = Experiment | Marker | Comparison | Lab | LibraryEntry;

/** Raw access for the Google Drive sync (src/drive): records are stored as given (updatedAt is not changed). */
export const syncStore = {
  /** The hash of every record. Those of the experiments are kept, so that their images are read once per version. */
  async hashes(store: StoreName, hash: (record: StoredRecord) => Promise<string>): Promise<Map<string, string>> {
    const d = await db();
    const out = new Map<string, string>();
    if (store !== 'experiments') {
      for (const r of await d.getAll(store)) out.set(r.id, await hash(r));
      return out;
    }
    const tx = d.transaction(['experiments', 'revs']);
    const [ids, revs] = await Promise.all([tx.objectStore('experiments').getAllKeys(), tx.objectStore('revs').getAll()]);
    const known = new Map(revs.map((r) => [r.id, r.hash]));
    for (const id of ids) {
      const kept = known.get(id);
      if (kept) {
        out.set(id, kept);
        continue;
      }
      const read = d.transaction(ALL);
      const rev = (await read.objectStore('revs').get(id))?.rev;
      const e = await readExperiment(read, id);
      if (!e) continue; // Deleted meanwhile.
      const h = await hash(e);
      out.set(id, h);
      const write = d.transaction('revs', 'readwrite');
      if (rev && (await write.store.get(id))?.rev === rev) await write.store.put({ id, rev, hash: h });
      await write.done;
    }
    return out;
  },
  async get(store: StoreName, id: string): Promise<StoredRecord | undefined> {
    return readRecord((await db()).transaction(ALL), store, id);
  },
  async put(store: StoreName, records: StoredRecord[]): Promise<void> {
    const tx = (await db()).transaction(ALL, 'readwrite');
    for (const r of records) {
      if (store === 'experiments') await putExperiment(tx, r as Experiment);
      else await tx.objectStore(store).put(r as never);
    }
    await tx.done;
    changed();
  },
  async remove(store: StoreName, ids: string[]): Promise<void> {
    const tx = (await db()).transaction(ALL, 'readwrite');
    for (const id of ids) {
      if (store === 'experiments') await removeExperiment(tx, id);
      else await tx.objectStore(store).delete(id);
    }
    await tx.done;
    changed();
  },
};
