// Unfinished work of the assistant. It is kept apart from the experiments, so that saving it never changes a stored
// experiment (a finished one stays available until the new analysis is finished), and in a database of its own, so
// that older copies of the app still open the main one. It is not synced nor included in backups.
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Experiment } from '../core/types';

export interface Edit {
  /** One per editing session: two tabs never overwrite each other's work. */
  id: string;
  savedAt: number;
  /** `updatedAt` of the stored experiment it started from; null for a new one. */
  base: number | null;
  /** The stored experiment was finished. */
  finished: boolean;
  /** The work as a draft; `id` is that of the stored experiment. */
  experiment: Experiment;
}

interface EditsDB extends DBSchema {
  edits: { key: string; value: Edit };
}

let dbPromise: Promise<IDBPDatabase<EditsDB>> | null = null;
function db() {
  dbPromise ??= openDB<EditsDB>('gelj-edits', 1, {
    upgrade(d) {
      d.createObjectStore('edits', { keyPath: 'id' });
    },
    blocking(_current, _next, event) {
      (event.target as IDBDatabase).close();
      dbPromise = null;
    },
  }).catch((e: unknown) => {
    dbPromise = null;
    throw e;
  });
  return dbPromise;
}

const listeners = new Set<() => void>();
const channel = typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('gelj-edits') : null;
if (channel) channel.onmessage = () => listeners.forEach((fn) => fn());

export function onEditsChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function changed() {
  listeners.forEach((fn) => fn());
  channel?.postMessage('changed');
}

/** Unfinished work, the latest first. */
export async function listEdits(): Promise<Edit[]> {
  return (await (await db()).getAll('edits')).sort((a, b) => b.savedAt - a.savedAt);
}

export async function saveEdit(e: Edit): Promise<void> {
  await (await db()).put('edits', e);
  changed();
}

export async function deleteEdit(id: string): Promise<void> {
  await (await db()).delete('edits', id);
  changed();
}

/** Deletes the unfinished work of an experiment. */
export async function deleteEditsOf(experimentId: string): Promise<void> {
  for (const e of await listEdits()) if (e.experiment.id === experimentId) await deleteEdit(e.id);
}

const lockName = (id: string) => `gelj-edit-${id}`;

/** Marks unfinished work as open in this tab until the returned function is called (or the tab closes). */
export function holdEdit(id: string): () => void {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  navigator.locks?.request(lockName(id), () => held).catch(() => {});
  return release;
}

/** Whether an assistant, in this or another tab, has this work open. */
export async function isEditOpen(id: string): Promise<boolean> {
  const locks = await navigator.locks?.query();
  return !!locks?.held?.some((l) => l.name === lockName(id));
}
