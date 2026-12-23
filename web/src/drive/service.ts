// Google Drive sync service: the state shown in the top bar, sign-in/out and when to sync. Nothing here runs
// (and no Google script is loaded) unless Drive is configured at build time and the user has turned it on.
import { onChange, syncStore } from '../storage/db';
import { currentToken, dropToken, preloadSignIn, requestToken, revokeToken, tokenExpiry } from './auth';
import { FetchDrive } from './client';
import { driveEnabled } from './config';
import { checkShares, describeShare, emptyInbox, markAllSeen, markShares, unseenShares, visibleShares, type InboxState, type SharedFile } from './inbox';
import { createScheduler, renewalDue, type Scheduler } from './scheduler';
import { emptyState, isNetworkOrAuthError, hashRecord, pendingChanges, syncOnce, DriveError, type LocalStore, type SyncState } from './sync';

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
  /** Experiments others shared with this account through Drive, not dismissed or imported (newest first). */
  shares: SharedFile[];
  /** How many of them were not seen yet (the number on the top-bar indicator). */
  unseenShares: number;
  /** Also show a browser (system) notification for new shares; the user opted in. */
  notifyShares: boolean;
}

const PREFS_KEY = 'gelj.drive';
const STATE_KEY = 'gelj.drive.state';
/** Shared-with-me inbox, by Google account (e-mail). */
const INBOX_KEY = 'gelj.drive.inbox';
const AUTO_SYNC_DELAY = 5000;
const PERIODIC_SYNC = 5 * 60 * 1000;

interface Prefs {
  on: boolean;
  account: DriveStatus['account'];
  log: DriveStatus['log'];
  autoRenew: boolean;
  notifyShares: boolean;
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

const prefs: Prefs = load<Prefs>(PREFS_KEY, { on: false, account: null, log: [], autoRenew: true, notifyShares: false });
let syncState: SyncState = load<SyncState>(STATE_KEY, emptyState());

function loadInbox(account: string | null): InboxState {
  if (!account) return emptyInbox();
  const all = load<Record<string, InboxState>>(INBOX_KEY, {});
  return all[account] ? { ...emptyInbox(account), ...all[account] } : emptyInbox(account);
}
function saveInbox(s: InboxState) {
  if (!s.account) return;
  save(INBOX_KEY, { ...load<Record<string, InboxState>>(INBOX_KEY, {}), [s.account]: s });
}
let inbox: InboxState = loadInbox(prefs.on ? (prefs.account?.email ?? null) : null);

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
  shares: visibleShares(inbox),
  unseenShares: unseenShares(inbox),
  notifyShares: prefs.notifyShares,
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
  save(PREFS_KEY, { on: status.on, account: status.account, log: status.log, autoRenew: status.autoRenew, notifyShares: status.notifyShares } satisfies Prefs);
}

function note(texts: string[]) {
  if (!texts.length) return;
  const time = Date.now();
  set({ log: [...texts.map((text) => ({ time, text })), ...status.log].slice(0, 30) });
  savePrefs();
}

const local: LocalStore = {
  hashes: (kind) => syncStore.hashes(kind, hashRecord),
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

/** Token whose account was checked to be the one being synchronised. */
let checkedToken: string | null = null;

/** Google lets the user pick any account when access is renewed: never sync with one other than the chosen one. */
async function checkAccount(): Promise<void> {
  const t = currentToken();
  if (!t || t === checkedToken || !status.account) return;
  const { email } = await drive.about();
  if (email !== status.account.email) {
    dropToken();
    throw new DriveError(`You signed in as ${email}, but GelJ Web syncs with ${status.account.email}. Sign in with that account, or sign out first to change it.`, 409);
  }
  checkedToken = t;
}

function setInbox(s: InboxState) {
  inbox = s;
  saveInbox(s);
  set({ shares: visibleShares(s), unseenShares: unseenShares(s) });
}

/**
 * Looks for experiments shared with this account (after each sync, so on sign-in, after local changes and
 * every 5 minutes). Never fails the sync: if Drive refuses the listing the inbox simply stays as it was.
 */
async function refreshInbox(): Promise<void> {
  const account = status.account?.email ?? null;
  if (!account) return;
  // Another tab may have checked (and announced) already: start from the saved state.
  const current = loadInbox(account);
  try {
    const { state, fresh } = await checkShares(drive, current);
    setInbox(state);
    if (fresh.length) announce(fresh);
  } catch (e) {
    setInbox(current);
    if (!isNetworkOrAuthError(e)) console.warn('Could not look for shared experiments:', e);
  }
}

/** Browser notification for new shares, if the user opted in and allowed it. */
function announce(fresh: SharedFile[]) {
  if (!status.notifyShares || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    const n = new Notification('GelJ Web', {
      body: fresh.length === 1 ? describeShare(fresh[0]) : `${fresh.length} new shared experiment files:\n${fresh.map(describeShare).join('\n')}`,
      icon: './icons/icon-192.png',
      tag: 'gelj-shares',
    });
    n.onclick = () => {
      window.focus();
      window.dispatchEvent(new Event('gelj-open-shares'));
      n.close();
    };
  } catch {
    // Some browsers (Android) only allow notifications from a service worker; the top-bar indicator remains.
  }
}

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
      await checkAccount();
      const res = await syncOnce(local, drive, syncState, (s) => {
        syncState = s;
        save(STATE_KEY, s);
      });
      syncState = res.state;
      save(STATE_KEY, syncState);
      note(res.messages);
      progressed = res.uploaded + res.downloaded + res.deletedLocal + res.deletedRemote > 0;
      set({ phase: 'idle', lastSync: syncState.lastSync });
      await refreshInbox();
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
  // Another tab checked for shares, or the user dismissed one there.
  const storage = (e: StorageEvent) => {
    if (e.key === INBOX_KEY && status.account) {
      inbox = loadInbox(status.account.email);
      set({ shares: visibleShares(inbox), unseenShares: unseenShares(inbox) });
    }
  };
  window.addEventListener('storage', storage);
  stopWatching = () => {
    window.removeEventListener('click', click, true);
    window.removeEventListener('storage', storage);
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
      if (syncState.account && !window.confirm(`The data in this browser was synchronised with ${syncState.account}. If you continue, all of it, including that person's experiments, is also copied to the Google Drive of ${account.email}. Continue?`)) {
        dropToken();
        throw new Error('Sync was not turned on.');
      }
      // Another Google account: its Drive has nothing in common with the previous one.
      syncState = emptyState(account.email);
      save(STATE_KEY, syncState);
    }
    set({ on: true, account, phase: 'idle', lastSync: syncState.lastSync });
    savePrefs();
    setInbox(loadInbox(account.email));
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
 * in again with the same account resumes where it stopped. False if the access could not be revoked.
 */
export async function signOut(): Promise<boolean> {
  stopWatching?.();
  const revoked = await revokeToken();
  set({ on: false, account: null, phase: 'idle', pending: 0, error: null });
  savePrefs();
  // The account's inbox marks stay saved, so its shares are not announced again after signing in.
  inbox = emptyInbox();
  set({ shares: [], unseenShares: 0 });
  return revoked;
}

/** The user opened the list of shared experiments: they are no longer counted as new. */
export function sharesSeen() {
  if (inbox.account && status.unseenShares) setInbox(markAllSeen(loadInbox(inbox.account)));
}

/** Hides shared files from the list for good (this account). */
export function dismissShares(ids: string[]) {
  if (inbox.account) setInbox(markShares(loadInbox(inbox.account), ids, 'dismissed'));
}

/** Records that shared files were imported (also those opened from a link), so they are not announced. */
export function sharesImported(ids: string[]) {
  if (inbox.account) setInbox(markShares(loadInbox(inbox.account), ids, 'imported'));
}

/** "Check now" in the shared-experiments list (from a click: may renew Google's access). */
export async function checkSharesNow(): Promise<void> {
  if (!status.on) return;
  if (!currentToken()) await requestToken({ loginHint: status.account?.email });
  await refreshInbox();
}

/** Opt in to (or out of) browser notifications for new shares. Must be called from a click. */
export async function setNotifyShares(on: boolean): Promise<boolean> {
  if (on && typeof Notification !== 'undefined' && Notification.permission !== 'granted') {
    if ((await Notification.requestPermission()) !== 'granted') on = false;
  }
  if (typeof Notification === 'undefined') on = false;
  set({ notifyShares: on });
  savePrefs();
  return on;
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
