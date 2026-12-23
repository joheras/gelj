// Local persistence in IndexedDB. Everything stays in the user's browser.
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { BUILTIN_MARKERS } from '../core/markers';
import type { LibraryEntry } from '../core/identify';
import type { Comparison, Experiment, Lab, Marker } from '../core/types';
import { uid } from '../core/uid';
import { parseBackup, type BackupContents } from './backup';
import { importConflicts, resolveImport, type ConflictPolicy, type ImportConflict } from './importplan';

interface GelJDB extends DBSchema {
  experiments: { key: string; value: Experiment };
  markers: { key: string; value: Marker };
  comparisons: { key: string; value: Comparison };
  labs: { key: string; value: Lab };
  library: { key: string; value: LibraryEntry };
}

let dbPromise: Promise<IDBPDatabase<GelJDB>> | null = null;

function db() {
  if (!dbPromise) {
    dbPromise = openDB<GelJDB>('gelj', 3, {
      upgrade(d, oldVersion) {
        if (oldVersion < 1) {
          d.createObjectStore('experiments', { keyPath: 'id' });
          d.createObjectStore('markers', { keyPath: 'id' });
          d.createObjectStore('comparisons', { keyPath: 'id' });
        }
        if (oldVersion < 2) d.createObjectStore('labs', { keyPath: 'id' });
        if (oldVersion < 3) d.createObjectStore('library', { keyPath: 'id' });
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

export async function listExperiments(): Promise<Experiment[]> {
  const all = await (await db()).getAll('experiments');
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getExperiment(id: string): Promise<Experiment | undefined> {
  return (await db()).get('experiments', id);
}

/**
 * Saves an experiment. `base` is the `updatedAt` of the version that was opened for editing: if the stored one
 * is no longer that version (saved in another tab, or downloaded from Drive) it is left alone and the edited
 * version is saved as a separate copy. Returns the id it was saved under.
 */
export async function saveExperiment(e: Experiment, base?: number | null): Promise<{ id: string; copied: boolean }> {
  const tx = (await db()).transaction('experiments', 'readwrite');
  const stored = await tx.store.get(e.id);
  const copied = base !== undefined && !!stored && stored.updatedAt !== base;
  const id = copied ? uid() : e.id;
  await tx.store.put({ ...e, id, ...(copied ? { name: `${e.name} (edited copy)` } : {}), updatedAt: Math.max(Date.now(), (stored?.updatedAt ?? 0) + 1) });
  await tx.done;
  changed();
  return { id, copied };
}

/** Explains why something could not be saved, in particular a full disk. */
export function storageErrorMessage(e: unknown): string {
  const err = e as Error;
  if (err?.name === 'QuotaExceededError') return 'There is no space left for GelJ Web in this browser. Export and delete old experiments, or free disk space, and try again.';
  if (err?.name === 'VersionError') return 'GelJ Web was updated in another tab. Export a copy of your work and reload the page.';
  return `It could not be saved in this browser: ${err?.message || String(e)}`;
}

export async function deleteExperiment(id: string): Promise<void> {
  await (await db()).delete('experiments', id);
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
  const tx = d.transaction(['labs', 'experiments'], 'readwrite');
  await tx.objectStore('labs').delete(id);
  for (const e of await tx.objectStore('experiments').getAll()) {
    if (e.labId === id) await tx.objectStore('experiments').put({ ...e, labId: null });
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
  let experiments = await d.getAll('experiments');
  if (experimentIds) experiments = experiments.filter((e) => experimentIds.includes(e.id));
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
    const e = await d.get('experiments', id);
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
  const tx = (await db()).transaction(STORES, 'readonly');
  return importConflicts(b, await storedVersions(b, (store, id) => tx.objectStore(store).get(id)));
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
  const tx = (await db()).transaction(STORES, 'readwrite');
  const w = resolveImport(b, await storedVersions(b, (store, id) => tx.objectStore(store).get(id)), policy);
  for (const e of w.experiments) await tx.objectStore('experiments').put(e);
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

type StoreName = 'experiments' | 'markers' | 'comparisons' | 'labs' | 'library';

/** Raw access for the Google Drive sync (src/drive): records are stored as given (updatedAt is not changed). */
export const syncStore = {
  async list(store: StoreName): Promise<GelJDB[StoreName]['value'][]> {
    return (await db()).getAll(store);
  },
  async get(store: StoreName, id: string): Promise<GelJDB[StoreName]['value'] | undefined> {
    return (await db()).get(store, id);
  },
  async put(store: StoreName, records: GelJDB[StoreName]['value'][]): Promise<void> {
    const tx = (await db()).transaction(store, 'readwrite');
    for (const r of records) await tx.store.put(r as never);
    await tx.done;
    changed();
  },
  async remove(store: StoreName, ids: string[]): Promise<void> {
    const tx = (await db()).transaction(store, 'readwrite');
    for (const id of ids) await tx.store.delete(id);
    await tx.done;
    changed();
  },
};
