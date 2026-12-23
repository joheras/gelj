// Synchronisation of the local database with the user's Google Drive (see docs/drive.md).
//
// Every record (experiment, marker, comparison, laboratory, reference-library entry) is one JSON file in the
// "GelJ Web" folder of the user's Drive. The file is a GelJ Web backup holding just that record, so it is
// validated with parseBackup() when downloaded. The images of experiments are not inside it: each one is a
// separate binary image file named by the hash of its content, and the JSON refers to it as
// `gelj-image:<hash>`. An image is therefore uploaded once, however often the experiment's lanes, bands or
// metadata change, and is not downloaded again when this computer already has it.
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
import { canonicalJson } from '../core/json';
import type { LibraryEntry } from '../core/identify';
import type { Comparison, Experiment, Lab, Marker } from '../core/types';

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
  /** The `hashRecord` of every record, by id. Experiments are large: they are read one at a time, when needed. */
  hashes(kind: Kind): Promise<Map<string, string>>;
  get(kind: Kind, id: string): Promise<AnyRecord | undefined>;
  /** Writes all the records or, if it fails, none of them. */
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

/** An experiment image in Drive (metadata only). */
export interface RemoteImage {
  id: string;
  /** Hash of the image's data URL (imageHash). */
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
  /** Current metadata of one record file; null if it was deleted or is in the trash. */
  stat(fileId: string): Promise<RemoteFile | null>;
  download(fileId: string): Promise<unknown>;
  /** Creates (no fileId) or replaces a record file. */
  upload(file: { kind: Kind; rid: string; hash: string; name: string; folderId: string; fileId?: string }, content: string): Promise<RemoteFile>;
  /** Every image file created by this app that is not in the trash. */
  listImages(): Promise<RemoteImage[]>;
  /** Stores a data URL as a binary image file. */
  uploadImage(image: { hash: string; folderId: string }, dataUrl: string): Promise<RemoteImage>;
  /** An image file, as a data URL. */
  downloadImage(fileId: string): Promise<string>;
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
  /** Hashes of the images the Drive file refers to (experiments). */
  images?: string[];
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

export async function hashRecord(r: unknown): Promise<string> {
  return hashString(canonicalJson(r));
}

/** Hash of an image's data URL: the name of its file in Drive. */
export const imageHash = (dataUrl: string) => hashString(dataUrl);

async function hashString(s: string): Promise<string> {
  const data = new TextEncoder().encode(s);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return Array.from(digest.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
}

export const IMAGE_REF = 'gelj-image:';
/** Images not referred to by any record are moved to the trash after this time (another computer may be uploading a record that uses them). */
export const ORPHAN_GRACE_MS = 24 * 3600 * 1000;

/** The same experiment with every image (data URL) replaced by `fn(image)`. */
async function mapImages(e: Experiment, fn: (image: string) => Promise<string>): Promise<Experiment> {
  return {
    ...e,
    originalImage: await fn(e.originalImage),
    image: await fn(e.image),
    normalised: await Promise.all(e.normalised.map(async (n) => ({ ...n, image: await fn(n.image) }))),
  };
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
    for (const [id, hash] of await local.hashes(kind)) {
      const k = key(kind, id);
      seen.add(k);
      if (state.records[k]?.localHash !== hash) n++;
    }
  }
  for (const k of Object.keys(state.records)) if (!seen.has(k)) n++;
  return n;
}

function conflictName(name: string, from: string): string {
  return `${name} (conflict copy from ${from} ${new Date().toISOString().slice(0, 16).replace('T', ' ')})`;
}

/**
 * A copy of a record under a new id, so that both versions survive a conflict. The id depends only on the
 * record and its contents (`hash`), so resolving the same conflict again does not add another copy.
 */
function copyRecord(r: Experiment | Marker | Comparison | Lab, hash: string, from: string): AnyRecord {
  return { ...r, id: `${r.id}-conflict-${hash.slice(0, 12)}`, name: conflictName(r.name, from) };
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

  // Images in Drive by hash, and (built when first needed) the images this computer already has.
  const images = new Map<string, RemoteImage>();
  for (const im of await drive.listImages()) {
    const prev = images.get(im.hash);
    if (!prev || im.modifiedTime > prev.modifiedTime) images.set(im.hash, im);
  }
  /** Experiment of this computer that has each image. */
  let localImages: Map<string, string> | null = null;
  /** Images of the last experiment read, or downloaded since then. */
  let atHand = new Map<string, string>();
  const readImages = async (id: string) => {
    atHand = new Map();
    const e = (await local.get('experiments', id)) as Experiment | undefined;
    if (e) await mapImages(e, async (im) => (atHand.set(await imageHash(im), im), im));
  };
  const knownImage = async (hash: string): Promise<string | undefined> => {
    if (!localImages) {
      localImages = new Map();
      for (const id of (await local.hashes('experiments')).keys()) {
        await readImages(id);
        for (const h of atHand.keys()) localImages.set(h, id);
      }
    }
    const id = localImages.get(hash);
    if (!atHand.has(hash) && id !== undefined) await readImages(id);
    return atHand.get(hash);
  };

  /** The record as written in Drive: experiment images are uploaded (if new) and replaced by references. */
  const toRemote = async (kind: Kind, r: AnyRecord): Promise<{ record: AnyRecord; refs?: string[] }> => {
    if (kind !== 'experiments') return { record: r };
    const refs = new Set<string>();
    const record = await mapImages(r as Experiment, async (im) => {
      if (!im.startsWith('data:')) return im;
      const hash = await imageHash(im);
      if (!images.has(hash)) images.set(hash, await drive.uploadImage({ hash, folderId }, im));
      refs.add(hash);
      return IMAGE_REF + hash;
    });
    return { record, refs: [...refs] };
  };
  /** A downloaded record file with its image references resolved (from this computer when possible). */
  const fromRemote = async (kind: Kind, rid: string, data: unknown): Promise<{ record: AnyRecord; refs?: string[] }> => {
    if (kind !== 'experiments') return { record: unwrapRecord(kind, rid, data) };
    const refs = new Set<string>();
    const resolve = async (im: unknown) => {
      if (typeof im !== 'string' || !im.startsWith(IMAGE_REF)) return im;
      const hash = im.slice(IMAGE_REF.length);
      refs.add(hash);
      const known = await knownImage(hash);
      if (known) return known;
      const remoteImage = images.get(hash);
      if (!remoteImage) throw new Error(`an image of the experiment (${hash}) is missing in Google Drive`);
      const got = await drive.downloadImage(remoteImage.id);
      atHand.set(hash, got);
      return got;
    };
    const b = data as { experiments?: Record<string, unknown>[] };
    if (b && Array.isArray(b.experiments)) {
      for (const e of b.experiments) {
        if (!e || typeof e !== 'object') continue;
        e.originalImage = await resolve(e.originalImage);
        e.image = await resolve(e.image);
        if (Array.isArray(e.normalised)) for (const n of e.normalised as Record<string, unknown>[]) if (n && typeof n === 'object') n.image = await resolve(n.image);
      }
    }
    return { record: unwrapRecord(kind, rid, data), refs: [...refs] };
  };

  /**
   * Uploads a record; `replace` is the version in Drive it replaces. If another computer changed that file in
   * the meantime nothing is uploaded: both sides are then changed, and the next sync resolves the conflict.
   */
  const upload = async (kind: Kind, r: AnyRecord, localHash: string, replace?: RemoteFile): Promise<boolean> => {
    const { record, refs } = await toRemote(kind, r);
    if (replace && (await drive.stat(replace.id))?.hash !== replace.hash) return false;
    const fileId = replace?.id;
    const f = await drive.upload({ kind, rid: r.id, hash: localHash, name: recordName(kind, r), folderId, fileId }, JSON.stringify(wrapRecord(kind, record)));
    state.records[key(kind, r.id)] = { fileId: f.id, localHash, remoteHash: f.hash, ...(refs ? { images: refs } : {}) };
    res.uploaded++;
    return true;
  };
  /** The record was saved again while this sync was running: leave it for the next sync. */
  const changedMeanwhile = async (kind: Kind, id: string, expected: string | null) => {
    const cur = await local.get(kind, id);
    return (cur ? await hashRecord(cur) : null) !== expected;
  };
  const download = async (kind: Kind, f: RemoteFile, expected: string | null, copy?: AnyRecord): Promise<AnyRecord | null> => {
    const { record: r, refs } = await fromRemote(kind, f.rid, await drive.download(f.id));
    if (await changedMeanwhile(kind, f.rid, expected)) return null;
    // The copy of the local version (conflicts) is written together with the version that replaces it.
    await local.put(kind, copy ? [r, copy] : [r]);
    state.records[key(kind, f.rid)] = { fileId: f.id, localHash: await hashRecord(r), remoteHash: f.hash, ...(refs ? { images: refs } : {}) };
    res.downloaded++;
    return r;
  };
  /** Both versions changed: true if they hold the same data once normalised (no real conflict). */
  const sameContent = async (kind: Kind, r: AnyRecord, f: RemoteFile): Promise<{ same: boolean; remoteRecord: AnyRecord; refs?: string[] }> => {
    const { record: remoteRecord, refs } = await fromRemote(kind, f.rid, await drive.download(f.id));
    const localNorm = unwrapRecord(kind, r.id, JSON.parse(JSON.stringify(wrapRecord(kind, r))));
    return { same: canonicalJson(localNorm) === canonicalJson(remoteRecord), remoteRecord, refs };
  };

  for (const kind of KINDS) {
    const localHashes = await local.hashes(kind);
    const ids = new Set<string>(localHashes.keys());
    for (const f of remote.values()) if (f.kind === kind) ids.add(f.rid);
    for (const k of Object.keys(state.records)) if (k.startsWith(`${kind}:`)) ids.add(k.slice(kind.length + 1));

    for (const id of ids) {
      const k = key(kind, id);
      const base = state.records[k];
      try {
        // A file missing from the listing is asked for by its id before it is taken as deleted.
        const f = remote.get(k) ?? (base ? ((await drive.stat(base.fileId)) ?? undefined) : undefined);
        const localHash = localHashes.get(id) ?? null;
        const localChanged = !base || localHash !== base.localHash;
        const remoteChanged = !base || (f?.hash ?? null) !== base.remoteHash || (!!f && f.id !== base.fileId);
        const upToDate = !localChanged && !remoteChanged;
        const r = localHash === null || upToDate ? undefined : await local.get(kind, id);
        // Saved again or deleted since its hash was read: leave it for the next sync.
        if (localHash !== null && !upToDate && (!r || (await hashRecord(r)) !== localHash)) continue;
        if (localHash === null && !f) {
          delete state.records[k];
        } else if (upToDate) {
          // Nothing to do.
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
          if (!remoteChanged) await upload(kind, r, localHash!, f);
          else if (!localChanged) await download(kind, f, localHash);
          else {
            const { same, remoteRecord, refs } = await sameContent(kind, r, f);
            if (same) state.records[k] = { fileId: f.id, localHash: localHash!, remoteHash: f.hash, ...(refs ? { images: refs } : {}) };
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

  // Images no record refers to any more (experiment deleted, image replaced) go to the trash. Only when every
  // record in Drive is known at its current version (so its images are known), and only after a grace time.
  const fullyKnown = [...remote.values()].every((f) => state.records[key(f.kind, f.rid)]?.remoteHash === f.hash && state.records[key(f.kind, f.rid)]?.fileId === f.id);
  if (fullyKnown) {
    const used = new Set(Object.values(state.records).flatMap((s) => s.images ?? []));
    const now = Date.now();
    for (const im of images.values()) {
      const t = Date.parse(im.modifiedTime);
      if (!used.has(im.hash) && Number.isFinite(t) && now - t > ORPHAN_GRACE_MS) await drive.trash(im.id);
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
      if (!(await upload(kind, r, localHash, f))) return;
      res.messages.push(`Reference-library entry ${r.id} changed here and on another computer; this computer's version was kept.`);
      return;
    }
    const localWins = kind === 'experiments' && (r as Experiment).updatedAt > (remoteRecord as Experiment).updatedAt;
    if (localWins) {
      const copy = copyRecord(remoteRecord as Experiment, f.hash, 'Drive');
      if (!(await local.get(kind, copy.id))) await local.put(kind, [copy]);
      if (!(await upload(kind, r, localHash, f))) return;
    } else if (!(await download(kind, f, localHash, copyRecord(r as Marker, localHash, 'this computer')))) return;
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
