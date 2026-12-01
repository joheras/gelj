// Google Drive sync service: the state shown in the top bar, sign-in/out and when to sync. Nothing here runs
// (and no Google script is loaded) unless Drive is configured at build time and the user has turned it on.
import { onChange, syncStore } from '../storage/db';
import { currentToken, dropToken, preloadSignIn, requestToken, revokeToken, tokenExpiry } from './auth';
import { FetchDrive } from './client';
import { driveEnabled } from './config';
import { createScheduler, renewalDue, type Scheduler } from './scheduler';
import { emptyState, isNetworkOrAuthError, pendingChanges, syncOnce, DriveError, type LocalStore, type SyncState } from './sync';

export interface DriveStatus {
  /** Drive is configured in this build. */
  available: boolean;
  /** The user turned sync on (and has not signed out). */
  on: boolean;
  account: { email: string; name: string } | null;
  phase: 'idle' | 'syncing' | 'offline' | 'needs-auth' | 'error';
  /** Local changes not yet in Drive. */
  pending: number;
  lastSync: number | null;
  error: string | null;
  /** Recent notes (conflicts, skipped files), newest first. */
  log: { time: number; text: string }[];
  /** Renew Google's access on the next click when it is about to expire (see startWatching). */
  autoRenew: boolean;
}

const PREFS_KEY = 'gelj.drive';
const STATE_KEY = 'gelj.drive.state';
const AUTO_SYNC_DELAY = 5000;
const PERIODIC_SYNC = 5 * 60 * 1000;

interface Prefs {
  on: boolean;
  account: DriveStatus['account'];
  log: DriveStatus['log'];
  autoRenew: boolean;
}

function load<T>(key: string, fallback: T): T {
  try {
    return { ...fallback, ...(JSON.parse(localStorage.getItem(key) ?? 'null') ?? {}) };
  } catch {
    return fallback;
  }
}
function save(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    // Storage full or unavailable: the sync state is rebuilt by comparing contents next time.
  }
}

const prefs: Prefs = load<Prefs>(PREFS_KEY, { on: false, account: null, log: [], autoRenew: true });
let syncState: SyncState = load<SyncState>(STATE_KEY, emptyState());

let status: DriveStatus = {
  available: driveEnabled(),
  on: driveEnabled() && prefs.on,
  account: prefs.account,
  phase: 'idle',
  pending: 0,
  lastSync: syncState.lastSync,
  error: null,
  log: prefs.log,
  autoRenew: prefs.autoRenew,
};
const listeners = new Set<() => void>();

function set(patch: Partial<DriveStatus>) {
  status = { ...status, ...patch };
  listeners.forEach((l) => l());
}

export function subscribeDrive(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
export function getDriveStatus(): DriveStatus {
  return status;
}

function savePrefs() {
  save(PREFS_KEY, { on: status.on, account: status.account, log: status.log, autoRenew: status.autoRenew } satisfies Prefs);
}

function note(texts: string[]) {
  if (!texts.length) return;
  const time = Date.now();
  set({ log: [...texts.map((text) => ({ time, text })), ...status.log].slice(0, 30) });
  savePrefs();
}

const local: LocalStore = {
  list: (kind) => syncStore.list(kind),
  get: (kind, id) => syncStore.get(kind, id),
  put: (kind, records) => syncStore.put(kind, records),
  remove: (kind, ids) => syncStore.remove(kind, ids),
};

/** The current token for API calls; never opens a popup (the user must click to sign in again). */
async function token(): Promise<string> {
  const t = currentToken();
  if (!t) throw new DriveError('Sign in again to continue syncing.', 401);
  return t;
}

const drive = new FetchDrive(token);

async function refreshPending() {
  if (!status.on) return;
  try {
    set({ pending: await pendingChanges(local, syncState) });
  } catch {
    // Not critical.
  }
}

/** One sync, protected against other tabs of the app syncing at the same time. */
async function runSync(): Promise<void> {
  if (!status.on) return;
  if (!navigator.onLine) {
    set({ phase: 'offline' });
    await refreshPending();
    return;
  }
  if (!currentToken()) {
    set({ phase: 'needs-auth' });
    await refreshPending();
    return;
  }
  const work = async () => {
    // Another tab may have synced: start from the latest saved state.
    syncState = load<SyncState>(STATE_KEY, emptyState());
    set({ phase: 'syncing', error: null });
    let progressed = false;
    try {
      const res = await syncOnce(local, drive, syncState, (s) => {
        syncState = s;
        save(STATE_KEY, s);
      });
      syncState = res.state;
      save(STATE_KEY, syncState);
      note(res.messages);
      progressed = res.uploaded + res.downloaded + res.deletedLocal + res.deletedRemote > 0;
      set({ phase: 'idle', lastSync: syncState.lastSync });
    } catch (e) {
      save(STATE_KEY, syncState);
      if (e instanceof DriveError && e.status === 401) {
        dropToken();
        set({ phase: 'needs-auth' });
      } else if (!navigator.onLine || e instanceof TypeError) {
        set({ phase: 'offline' });
      } else {
        set({ phase: 'error', error: (e as Error).message });
      }
      if (!isNetworkOrAuthError(e)) console.warn('Drive sync failed:', e);
    }
    await refreshPending();
    // Conflict copies and changes saved during the sync go out with the next one.
    if (progressed && status.pending > 0) scheduler?.poke();
  };
  const locks = (navigator as Navigator & { locks?: { request(name: string, fn: () => Promise<void>): Promise<void> } }).locks;
  if (locks) await locks.request('gelj-drive-sync', work);
  else await work();
}

let scheduler: Scheduler | null = null;
let stopWatching: (() => void) | null = null;

function startWatching() {
  if (stopWatching) return;
  scheduler = createScheduler(runSync, AUTO_SYNC_DELAY);
  const s = scheduler;
  const unsubscribe = onChange(() => {
    if (status.phase === 'syncing') return; // changes written by the sync itself
    void refreshPending();
    s.poke();
  });
  const online = () => s.poke();
  const visible = () => document.visibilityState === 'visible' && s.poke();
  const offline = () => set({ phase: 'offline' });
  window.addEventListener('online', online);
  window.addEventListener('offline', offline);
  document.addEventListener('visibilitychange', visible);
  const interval = setInterval(() => s.poke(), PERIODIC_SYNC);

  // Google gives the browser one-hour tokens and no refresh token (that would need a server), and its sign-in
  // window may only be opened from a user action. So the token is renewed on the user's next click once it
  // is about to expire: with the access already granted, Google's window opens and closes by itself, and
  // syncing goes on without the user having to press "Sync now". Clicks on the gel canvas (editing) are left
  // alone. The user can turn this off in the Drive panel.
  if (status.autoRenew) void preloadSignIn().catch(() => {});
  let lastFailure = 0;
  const click = (e: MouseEvent) => {
    if (!renewalDue({ now: Date.now(), expiry: tokenExpiry(), lastFailure, online: navigator.onLine, enabled: status.on && status.autoRenew })) return;
    if (e.target instanceof Element && e.target.closest('canvas, .modal')) return;
    requestToken({ loginHint: status.account?.email }).then(
      () => s.now(),
      () => {
        lastFailure = Date.now();
      },
    );
  };
  window.addEventListener('click', click, true);
  stopWatching = () => {
    window.removeEventListener('click', click, true);
    unsubscribe();
    window.removeEventListener('online', online);
    window.removeEventListener('offline', offline);
    document.removeEventListener('visibilitychange', visible);
    clearInterval(interval);
    s.dispose();
    scheduler = null;
    stopWatching = null;
  };
}

/** Called once at start-up: resumes syncing if the user turned it on before. */
export function initDrive() {
  if (!status.on) return;
  startWatching();
  void scheduler?.now();
}

/** Turns sync on: signs in with Google (popup) and syncs. Must be called from a click. */
export async function signIn(): Promise<void> {
  set({ error: null });
  try {
    await requestToken({ consent: !status.account });
    const account = await drive.about();
    if (syncState.account !== account.email) {
      // Another Google account: its Drive has nothing in common with the previous one.
      syncState = emptyState(account.email);
      save(STATE_KEY, syncState);
    }
    set({ on: true, account, phase: 'idle', lastSync: syncState.lastSync });
    savePrefs();
    startWatching();
    await scheduler?.now();
  } catch (e) {
    set({ error: (e as Error).message });
    throw e;
  }
}

/** "Sync now": asks Google for a new token first if needed (from a click). */
export async function syncNow(): Promise<void> {
  if (!status.on) return signIn();
  if (!currentToken() && navigator.onLine) {
    try {
      await requestToken({ loginHint: status.account?.email });
    } catch (e) {
      set({ phase: 'needs-auth', error: (e as Error).message });
      return;
    }
  }
  startWatching();
  await scheduler?.now();
}

/**
 * Turns sync off and revokes GelJ Web's access to Drive. Local data and the files in Drive are kept; signing
 * in again with the same account resumes where it stopped.
 */
export async function signOut(): Promise<void> {
  stopWatching?.();
  await revokeToken();
  set({ on: false, account: null, phase: 'idle', pending: 0, error: null });
  savePrefs();
}

export function setAutoRenew(on: boolean) {
  set({ autoRenew: on });
  savePrefs();
  if (on && status.on) void preloadSignIn().catch(() => {});
}

/** A valid token for the share/open dialogs, asking the user if needed (from a click). */
export async function ensureToken(): Promise<string> {
  return currentToken() ?? (await requestToken({ loginHint: status.account?.email, consent: !status.account }));
}

export { drive as driveClient };

/** The GelJ Web folder (created if needed), for share files. */
export async function ensureFolder(): Promise<string> {
  if (syncState.folderId && (await drive.folderExists(syncState.folderId))) return syncState.folderId;
  const id = (await drive.findFolder()) ?? (await drive.createFolder());
  if (status.on) {
    syncState = { ...syncState, folderId: id };
    save(STATE_KEY, syncState);
  }
  return id;
}
