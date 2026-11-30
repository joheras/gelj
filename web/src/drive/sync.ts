// Synchronisation of the local database with the user's Google Drive (see docs/drive.md).
//
// Every record (experiment, marker, comparison, laboratory, reference-library entry) is one JSON file in the
// "GelJ Web" folder of the user's Drive. The file is a GelJ Web backup holding just that record, so it is
// validated with parseBackup() when downloaded and can also be imported by hand.
//
// The sync is a three-way comparison per record between the local copy, the Drive copy and the state of both
// at the last successful sync (content hashes kept in SyncState). Only records that changed are transferred.
// Nothing local is overwritten or deleted unless it is unchanged since the last sync; when both sides changed,
// both versions are kept (see resolveConflict).
//
// This module does not know about IndexedDB, fetch or Google: it works on the LocalStore and DriveClient
// interfaces, so it is unit-tested with in-memory implementations (sync.test.ts).
import type { Backup } from '../storage/db';
import { parseBackup } from '../storage/backup';
import type { LibraryEntry } from '../core/identify';
import type { Comparison, Experiment, Lab, Marker } from '../core/types';
import { uid } from '../core/uid';

export const KINDS = ['experiments', 'markers', 'comparisons', 'labs', 'library'] as const;
export type Kind = (typeof KINDS)[number];

export interface RecordOf {
  experiments: Experiment;
  markers: Marker;
  comparisons: Comparison;
  labs: Lab;
  library: LibraryEntry;
}
export type AnyRecord = RecordOf[Kind];

/** The local database, as seen by the sync. Writes must not change the records (no new updatedAt). */
export interface LocalStore {
  list(kind: Kind): Promise<AnyRecord[]>;
  get(kind: Kind, id: string): Promise<AnyRecord | undefined>;
  put(kind: Kind, records: AnyRecord[]): Promise<void>;
  remove(kind: Kind, ids: string[]): Promise<void>;
}

/** A record file in Drive (metadata only). */
export interface RemoteFile {
  id: string;
  kind: Kind;
  /** Record id. */
  rid: string;
  /** Hash of the record content written by the device that uploaded it. */
  hash: string;
  modifiedTime: string;
}

/** The subset of the Drive API used by the sync (implemented with fetch in client.ts). */
export interface DriveClient {
  /** The GelJ Web folder created by this app, or null. */
  findFolder(): Promise<string | null>;
  createFolder(): Promise<string>;
  /** False if the folder was deleted or is in the trash. */
  folderExists(id: string): Promise<boolean>;
  /** Every record file created by this app that is not in the trash, wherever it is. */
  listRecords(): Promise<RemoteFile[]>;
  download(fileId: string): Promise<unknown>;
  /** Creates (no fileId) or replaces a record file. */
  upload(file: { kind: Kind; rid: string; hash: string; name: string; folderId: string; fileId?: string }, content: string): Promise<RemoteFile>;
  /** Moves a file to the Drive trash (recoverable for 30 days). */
  trash(fileId: string): Promise<void>;
}

/** What is known about one record at the end of the last successful sync. */
export interface SyncedRecord {
  fileId: string;
  /** Hash of the local record as it was after the sync. */
  localHash: string;
  /** Hash written in the Drive file as it was after the sync. */
  remoteHash: string;
}

export interface SyncState {
  /** Google account the state belongs to; a different account starts from scratch. */
  account: string | null;
  folderId: string | null;
  /** By record key `${kind}:${id}`. */
  records: Record<string, SyncedRecord>;
  lastSync: number | null;
}

export const emptyState = (account: string | null = null): SyncState => ({ account, folderId: null, records: {}, lastSync: null });

export interface SyncResult {
  uploaded: number;
  downloaded: number;
  deletedLocal: number;
  deletedRemote: number;
  /** Human-readable notes about conflicts and anything unusual, for the sync panel. */
  messages: string[];
  state: SyncState;
}

const key = (kind: Kind, id: string) => `${kind}:${id}`;

/** JSON with sorted object keys, so equal records always hash the same. */
export function canonicalJson(v: unknown): string {
  return JSON.stringify(v, (_k, x) =>
    x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, (x as Record<string, unknown>)[k]])) : x,
  );
}

export async function hashRecord(r: unknown): Promise<string> {
  const data = new TextEncoder().encode(canonicalJson(r));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return Array.from(digest.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** A GelJ Web backup holding a single record: the content of a Drive record file. */
export function wrapRecord(kind: Kind, record: AnyRecord): Backup {
  const b: Backup = { format: 'gelj-web', version: 1, exportedAt: new Date().toISOString(), experiments: [], markers: [], comparisons: [], labs: [], library: [] };
  (b[kind] as AnyRecord[]).push(record);
  return b;
}

/** Validates a downloaded record file; throws if it is not a valid single-record backup of that kind and id. */
export function unwrapRecord(kind: Kind, rid: string, data: unknown): AnyRecord {
  const contents = parseBackup(data);
  const r = (contents[kind] as AnyRecord[]).find((x) => x.id === rid);
  if (!r) throw new Error(`the Drive file does not contain ${kind} record ${rid}`);
  return r;
}

export function recordName(kind: Kind, r: AnyRecord): string {
  const label = 'name' in r ? r.name : r.type;
  const short = label.replace(/[\\/:*?"<>|]+/g, '_').slice(0, 60);
  return `${kind.replace(/s$/, '')} - ${short} - ${r.id.replace(/\//g, '_')}.json`;
}

/** Number of local changes not yet in Drive (records added, modified or deleted since the last sync). */
export async function pendingChanges(local: LocalStore, state: SyncState): Promise<number> {
  let n = 0;
  const seen = new Set<string>();
  for (const kind of KINDS) {
    for (const r of await local.list(kind)) {
      const k = key(kind, r.id);
      seen.add(k);
      if (state.records[k]?.localHash !== (await hashRecord(r))) n++;
    }
  }
  for (const k of Object.keys(state.records)) if (!seen.has(k)) n++;
  return n;
}

function conflictName(name: string, from: string): string {
  return `${name} (conflict copy from ${from} ${new Date().toISOString().slice(0, 16).replace('T', ' ')})`;
}

/** A copy of a record under a new id, so that both versions survive a conflict. Null for library entries. */
function copyRecord(kind: Kind, r: AnyRecord, from: string): AnyRecord | null {
  if (kind === 'library') return null;
  const named = r as Experiment | Marker | Comparison | Lab;
  return { ...named, id: uid(), name: conflictName(named.name, from) };
}

/**
 * One synchronisation pass. Returns the new state; the caller saves it. Throws on network/Drive errors
 * (records already transferred are reflected in the state passed to `onProgress`, so an interrupted
 * sync resumes without repeating them).
 */
export async function syncOnce(local: LocalStore, drive: DriveClient, initial: SyncState, onProgress?: (s: SyncState) => void): Promise<SyncResult> {
  const state: SyncState = { ...initial, records: { ...initial.records } };
  const res: SyncResult = { uploaded: 0, downloaded: 0, deletedLocal: 0, deletedRemote: 0, messages: [], state };
  const progress = () => onProgress?.({ ...state, records: { ...state.records } });

  // The folder: if it was deleted or trashed by the user, start again from the local data. Nothing local is
  // deleted because records are missing in Drive in that case.
  if (state.folderId && !(await drive.folderExists(state.folderId))) {
    res.messages.push('The GelJ Web folder was removed from Google Drive; your local data is uploaded again.');
    state.folderId = null;
    state.records = {};
  }
  if (!state.folderId) state.folderId = (await drive.findFolder()) ?? (await drive.createFolder());
  const folderId = state.folderId;

  // Remote files by record key; if two devices created the same record at once, the newest file wins.
  const remote = new Map<string, RemoteFile>();
  for (const f of await drive.listRecords()) {
    const k = key(f.kind, f.rid);
    const prev = remote.get(k);
    if (!prev || f.modifiedTime > prev.modifiedTime) remote.set(k, f);
  }

  // Safety net: Drive holds none of the records synced before (e.g. all files trashed by hand). Treat it
  // as a new, empty Drive rather than deleting everything locally.
  const syncedKeys = Object.keys(state.records);
  if (syncedKeys.length > 0 && remote.size === 0) {
    res.messages.push('No GelJ Web records were found in Google Drive; your local data is uploaded again instead of being deleted.');
    state.records = {};
  }

  const upload = async (kind: Kind, r: AnyRecord, localHash: string, fileId?: string) => {
    const f = await drive.upload({ kind, rid: r.id, hash: localHash, name: recordName(kind, r), folderId, fileId }, JSON.stringify(wrapRecord(kind, r)));
    state.records[key(kind, r.id)] = { fileId: f.id, localHash, remoteHash: f.hash };
    res.uploaded++;
  };
  /** The record was saved again while this sync was running: leave it for the next sync. */
  const changedMeanwhile = async (kind: Kind, id: string, expected: string | null) => {
    const cur = await local.get(kind, id);
    return (cur ? await hashRecord(cur) : null) !== expected;
  };
  const download = async (kind: Kind, f: RemoteFile, expected: string | null): Promise<AnyRecord | null> => {
    const r = unwrapRecord(kind, f.rid, await drive.download(f.id));
    if (await changedMeanwhile(kind, f.rid, expected)) return null;
    await local.put(kind, [r]);
    state.records[key(kind, f.rid)] = { fileId: f.id, localHash: await hashRecord(r), remoteHash: f.hash };
    res.downloaded++;
    return r;
  };
  /** Both versions changed: true if they hold the same data once normalised (no real conflict). */
  const sameContent = async (kind: Kind, r: AnyRecord, f: RemoteFile): Promise<{ same: boolean; remoteRecord: AnyRecord }> => {
    const remoteRecord = unwrapRecord(kind, f.rid, await drive.download(f.id));
    const localNorm = unwrapRecord(kind, r.id, JSON.parse(JSON.stringify(wrapRecord(kind, r))));
    return { same: canonicalJson(localNorm) === canonicalJson(remoteRecord), remoteRecord };
  };

  for (const kind of KINDS) {
    const localRecords = new Map((await local.list(kind)).map((r) => [r.id, r]));
    const ids = new Set<string>([...localRecords.keys()]);
    for (const f of remote.values()) if (f.kind === kind) ids.add(f.rid);
    for (const k of Object.keys(state.records)) if (k.startsWith(`${kind}:`)) ids.add(k.slice(kind.length + 1));

    for (const id of ids) {
      const k = key(kind, id);
      const r = localRecords.get(id);
      const f = remote.get(k);
      const base = state.records[k];
      const localHash = r ? await hashRecord(r) : null;
      const localChanged = !base || localHash !== base.localHash;
      const remoteChanged = !base || (f?.hash ?? null) !== base.remoteHash || (!!f && f.id !== base.fileId);

      try {
        if (!r && !f) {
          delete state.records[k];
        } else if (!localChanged && !remoteChanged) {
          // Up to date.
        } else if (r && !f) {
          if (base && !localChanged) {
            // Deleted in Drive (from another computer) and unchanged here.
            if (await changedMeanwhile(kind, id, localHash)) continue;
            await local.remove(kind, [id]);
            delete state.records[k];
            res.deletedLocal++;
          } else {
            if (base) res.messages.push(`"${label(r)}" was deleted on another computer but changed here; it was kept and uploaded again.`);
            await upload(kind, r, localHash!);
          }
        } else if (!r && f) {
          if (base && !remoteChanged) {
            // Deleted here: move the Drive file to the trash.
            await drive.trash(f.id);
            delete state.records[k];
            res.deletedRemote++;
          } else {
            const got = await download(kind, f, null);
            if (got && base) res.messages.push(`"${label(got)}" was deleted here but changed on another computer; it was restored.`);
          }
        } else if (r && f) {
          if (!remoteChanged) await upload(kind, r, localHash!, f.id);
          else if (!localChanged) await download(kind, f, localHash);
          else {
            const { same, remoteRecord } = await sameContent(kind, r, f);
            if (same) state.records[k] = { fileId: f.id, localHash: localHash!, remoteHash: f.hash };
            else await resolveConflict(kind, r, remoteRecord, f, localHash!);
          }
        }
      } catch (e) {
        if (isNetworkOrAuthError(e)) throw e;
        // A malformed Drive file must not stop the sync of everything else; it is left untouched.
        res.messages.push(`Skipped ${kind.replace(/s$/, '')} ${id}: ${(e as Error).message}`);
      }
      progress();
    }
  }

  /**
   * Both sides changed. Experiments: the most recently saved version keeps its id, the other one is kept as a
   * copy. Markers, laboratories and comparisons have no modification time: the Drive version keeps its id and
   * the local one becomes a copy. Reference-library entries (a type name and a comment) cannot be copied: the
   * local version wins and the previous one remains in the Drive file's revision history.
   */
  async function resolveConflict(kind: Kind, r: AnyRecord, remoteRecord: AnyRecord, f: RemoteFile, localHash: string) {
    if (kind === 'library') {
      await upload(kind, r, localHash, f.id);
      res.messages.push(`Reference-library entry ${r.id} changed here and on another computer; this computer's version was kept.`);
      return;
    }
    const localWins = kind === 'experiments' && (r as Experiment).updatedAt > (remoteRecord as Experiment).updatedAt;
    if (localWins) {
      await local.put(kind, [copyRecord(kind, remoteRecord, 'Drive')!]);
      await upload(kind, r, localHash, f.id);
    } else {
      if (!(await download(kind, f, localHash))) return;
      await local.put(kind, [copyRecord(kind, r, 'this computer')!]);
    }
    res.messages.push(`"${label(r)}" changed here and on another computer: both versions were kept (the older one as a conflict copy).`);
  }

  state.lastSync = Date.now();
  return res;
}

function label(r: AnyRecord): string {
  return 'name' in r ? r.name : r.id;
}

/** Errors that must stop the sync (to be retried later) rather than skip one record. */
export class DriveError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export function isNetworkOrAuthError(e: unknown): boolean {
  return e instanceof TypeError || (e instanceof DriveError && (e.status === 0 || e.status === 401 || e.status === 403 || e.status === 429 || e.status >= 500));
}
